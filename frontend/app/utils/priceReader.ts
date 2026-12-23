// ─────────────────────────────────────────────────────────────────────────────
// utils/priceReader.ts
//
// Reads daily closes and the price of now from Yahoo through the Worker. It
// changes nothing: the caller saves the answers.
// ─────────────────────────────────────────────────────────────────────────────

import type { PricePoint } from '@/types/vault'
import { rangeFrom } from '@/utils/pricePlan'
import type { PriceNeed } from '@/utils/pricePlan'

const READS_AT_A_TIME = 4
/** After this many symbols in a row with no answer, the service is down and the rest are not asked. */
const MAX_UNANSWERED = 4
const RETRY_DELAY_MS = 500
/** A larger relative change of a saved close is a split. */
const SPLIT_TOLERANCE = 0.01

export interface LivePrice {
  price: number
  /** The close of the trading day before `date`. */
  previousClose: number
  /** The trading day of the price (YYYY-MM-DD). */
  date: string
}

export type PriceAnswer =
  | {
      state: 'read'
      points: PricePoint[]
      /** The points replace the saved history: its closes have another scale. */
      whole: boolean
      live?: LivePrice
    }
  /** Yahoo does not list the symbol. For a held symbol with saved closes that is a failure: its price would grow old unseen. */
  | { state: 'unlisted' }
  | { state: 'failed' }

export interface PriceReader {
  read: (need: PriceNeed, saved: readonly PricePoint[]) => Promise<PriceAnswer>
}

export interface PriceReaderOptions {
  /** Worker base URL, with no trailing slash. */
  base: string
  fetchImpl: typeof fetch
  today: string
  retryDelayMs?: number
}

/** Runs at most `limit` jobs at a time, in the order they came. */
export function createPool(limit: number): <T>(job: () => Promise<T>) => Promise<T> {
  let open = 0
  const waiting: Array<() => void> = []
  return async (job) => {
    if (open >= limit) await new Promise<void>((resolve) => waiting.push(resolve))
    else open++
    try {
      return await job()
    } finally {
      // The next job takes over this place, so `open` stays as it is.
      const next = waiting.shift()
      if (next) next()
      else open--
    }
  }
}

function isPositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

interface History {
  points: PricePoint[]
  /** Day of the newest candle. It can be a day that has no close yet. */
  newestDay: string
  price: number | null
}

function parseHistory(body: unknown): History | null {
  const { candles, price } = (body ?? {}) as { candles?: unknown; price?: unknown }
  if (!Array.isArray(candles)) return null
  const points: PricePoint[] = []
  let newestDay = ''
  for (const candle of candles as Array<Partial<PricePoint> | null>) {
    if (typeof candle?.date !== 'string') continue
    if (candle.date > newestDay) newestDay = candle.date
    if (isPositive(candle.close)) points.push({ date: candle.date, close: candle.close })
  }
  points.sort((a, b) => a.date.localeCompare(b.date))
  return { points, newestDay, price: isPositive(price) ? price : null }
}

/**
 * Whether the saved closes have another scale than the fresh ones. The last saved close can be a price from the
 * middle of its day, so an earlier day decides when there is one.
 */
function isRescaled(saved: readonly PricePoint[], fresh: readonly PricePoint[]): boolean {
  const freshByDate = new Map(fresh.map((p) => [p.date, p.close]))
  const shared = saved.filter((p) => freshByDate.has(p.date))
  const last = saved.at(-1)
  const point = shared.findLast((p) => p.date !== last?.date) ?? shared.at(-1)
  if (!point) return false
  return Math.abs(freshByDate.get(point.date)! / point.close - 1) > SPLIT_TOLERANCE
}

/** The reads of one Sync. They share the limit of reads at a time and the count of unanswered ones. */
export function createPriceReader({ base, fetchImpl, today, retryDelayMs = RETRY_DELAY_MS }: PriceReaderOptions): PriceReader {
  const run = createPool(READS_AT_A_TIME)
  let unanswered = 0

  /** The parsed answer, `missing` for a symbol that Yahoo does not know, or `failed`. */
  async function ask<T>(path: string, parse: (body: unknown) => T | null): Promise<T | 'missing' | 'failed'> {
    let isAnswered = true
    for (let attempt = 0; attempt < 2; attempt++) {
      if (unanswered >= MAX_UNANSWERED) return 'failed'
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, retryDelayMs))
      isAnswered = true
      try {
        const res = await fetchImpl(`${base}${path}`)
        if (res.status === 404) {
          unanswered = 0
          return 'missing'
        }
        // A rate limit counts as no answer: it hits every symbol.
        isAnswered = res.status !== 429
        const parsed = res.ok ? parse(await res.json()) : null
        if (parsed !== null) {
          unanswered = 0
          return parsed
        }
      } catch {
        isAnswered = false
      }
    }
    if (!isAnswered) unanswered++
    return 'failed'
  }

  function readHistory(symbol: string, from: string): Promise<History | 'missing' | 'failed'> {
    return ask(`/api/market/history?symbol=${encodeURIComponent(symbol)}&range=${rangeFrom(from, today)}`, parseHistory)
  }

  /** The Worker of an earlier version sends no price with the history. */
  async function readQuote(symbol: string): Promise<number | null> {
    const price = await ask(`/api/market/quotes?symbols=${encodeURIComponent(symbol)}`, (body) => {
      const value = (body as Record<string, { price?: unknown } | undefined> | null)?.[symbol]?.price
      return isPositive(value) ? value : null
    })
    return typeof price === 'number' ? price : null
  }

  async function readLive(symbol: string, history: History): Promise<LivePrice | null> {
    const price = history.price ?? (await readQuote(symbol))
    if (price === null) return null
    const previous = history.points.findLast((p) => p.date < history.newestDay)
    return { price, previousClose: previous?.close ?? price, date: history.newestDay > today ? today : history.newestDay }
  }

  async function readOne(need: PriceNeed, saved: readonly PricePoint[]): Promise<PriceAnswer> {
    let history = await readHistory(need.symbol, need.from)
    if (history === 'failed') return { state: 'failed' }
    if (history === 'missing' || history.points.length === 0) return { state: need.held && saved.length > 0 ? 'failed' : 'unlisted' }

    const whole = isRescaled(saved, history.points)
    const first = saved[0]?.date ?? need.from
    if (whole && rangeFrom(first, today) !== rangeFrom(need.from, today)) {
      history = await readHistory(need.symbol, first < need.from ? first : need.from)
      if (typeof history === 'string' || history.points.length === 0) return { state: 'failed' }
    }
    if (!need.live) return { state: 'read', points: history.points, whole }

    const live = await readLive(need.symbol, history)
    return live ? { state: 'read', points: history.points, whole, live } : { state: 'failed' }
  }

  return { read: (need, saved) => run(() => readOne(need, saved)) }
}
