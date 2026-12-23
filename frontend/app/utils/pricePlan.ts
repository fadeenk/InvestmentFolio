// ─────────────────────────────────────────────────────────────────────────────
// utils/pricePlan.ts
//
// Which prices a Sync reads, and from which day. Pure.
//
// Rules (docs/superpowers/specs/2026-12-01-net-worth-design.md, section 21):
//   • What is held is read from its last saved close to today.
//   • What is no longer held is read only when the days it was held have a hole.
//   • A symbol that only paid dividends or interest was never held, so it is never read.
//   • A fund with no public ticker has its price from a bank file.
//   • A hole that Yahoo could not fill is read again after 30 days, not in each Sync.
// ─────────────────────────────────────────────────────────────────────────────

import { AssetType, ImportSource } from '@/types/enums'
import type { PriceGap, PricePoint, Transaction, VaultPayload } from '@/types/vault'
import { cryptoAccountIds } from '@/utils/accounts'
import { coinsDelta } from '@/utils/cryptoLedger'
import { YAHOO_DAY_WINDOW, yahooSymbolFor } from '@/utils/cryptoPrices'
import { METAL_LABELS, METAL_SYMBOLS, heldMetals } from '@/utils/metals'
import { addDays, daysBetween, localDate, todayISO } from '@/utils/netWorth'
import { BALANCE_HISTORY_START, cashEquivalentSymbols, currentPositions } from '@/utils/stockBalances'
import { sharesDelta } from '@/utils/stockLedger'
import { hasNoPublicTicker } from '@/utils/vestwell'

/** More days than this between two closes is a hole. A weekend with a holiday on each side is shorter. */
const MAX_HOLE_DAYS = 7
/** Saved days that each read includes, to notice a split. */
const OVERLAP_DAYS = 7
/** Yahoo is asked again for a hole that it could not fill after this many days. */
const ASK_AGAIN_DAYS = 30
/** History of a metal that has no saved price. */
const FIRST_METAL_DAYS = 365
/** Holdings below these are zero (floating-point dust). */
const SHARE_DUST = 5e-7
const COIN_DUST = 1e-10

export interface PriceNeed {
  kind: 'stock' | 'coin' | 'metal'
  /** The Yahoo symbol, which is the key in `priceHistory`. */
  symbol: string
  /** What the user calls it. */
  name: string
  /** The first day that the read must hold (YYYY-MM-DD). */
  from: string
  /** The day after which saved closes are missing. Null when the read only adds the newest days. */
  hole: string | null
  /** False for a holding that was sold: Yahoo may not list it any more. */
  held: boolean
  /** The holding needs the price of now, not only daily closes. */
  live: boolean
}

/** A held fund with no public ticker. `date` is the day of its newest price from a bank file. */
export interface FilePrice {
  symbol: string
  date: string | null
}

export interface PricePlan {
  needs: PriceNeed[]
  fromFile: FilePrice[]
}

interface PlanOptions {
  today?: string
  /** Coins of new records that are not in the file yet, each with the earliest day that needs a price. */
  incoming?: ReadonlyMap<string, string>
}

/** Days that an account held a symbol. `to` is the day it went to zero, or null while it is still held. */
interface Period {
  from: string
  to: string | null
}

/** The shortest Yahoo range that surely holds `from`. */
export function rangeFrom(from: string, today: string): string {
  const days = daysBetween(from, today)
  if (days <= 25) return '1mo'
  if (days <= 85) return '3mo'
  if (days <= 175) return '6mo'
  if (days <= 360) return '1y'
  if (days <= 725) return '2y'
  if (days <= 1820) return '5y'
  return '10y'
}

interface Move {
  date: string
  delta: number
}

function heldPeriods(moves: Move[], dust: number): Period[] {
  const periods: Period[] = []
  moves.sort((a, b) => a.date.localeCompare(b.date))
  let quantity = 0
  let open: Period | null = null
  for (const [i, move] of moves.entries()) {
    quantity += move.delta
    // Only the end of a day counts: a purchase and a sale on one day hold nothing.
    if (moves[i + 1]?.date === move.date) continue
    if (quantity > dust && !open) {
      open = { from: move.date, to: null }
      periods.push(open)
    } else if (quantity <= dust && open) {
      open.to = move.date
      open = null
    }
  }
  return periods
}

/** The held periods of each symbol, over all accounts. */
function periodsBySymbol(transactions: readonly Transaction[], delta: (tx: Transaction) => number, dust: number): Map<string, Period[]> {
  const moves = new Map<string, { symbol: string; list: Move[] }>()
  for (const tx of transactions) {
    const symbol = (tx.symbol ?? '').toUpperCase()
    const change = symbol ? delta(tx) : 0
    if (change === 0) continue
    const key = `${tx.accountId}::${symbol}`
    const entry = moves.get(key) ?? { symbol, list: [] }
    entry.list.push({ date: localDate(tx.date, '1970-01-01'), delta: change })
    moves.set(key, entry)
  }
  const bySymbol = new Map<string, Period[]>()
  for (const { symbol, list } of moves.values()) bySymbol.set(symbol, [...(bySymbol.get(symbol) ?? []), ...heldPeriods(list, dust)])
  return bySymbol
}

/** Tells whether Yahoo was asked for all these days not long ago. What is still missing in them does not exist. */
type IsAsked = (from: string, to: string) => boolean

function askedDays(gap: PriceGap | undefined, today: string): IsAsked {
  // A day in the future comes from a wrong clock.
  if (!gap || gap.askedOn > today || daysBetween(gap.askedOn, today) > ASK_AGAIN_DAYS) return () => false
  return (from, to) => from >= gap.from && to <= gap.askedOn
}

/** The day after which closes are missing in a period, or null when it has no hole. The days since the last close are no hole while it is held. */
function holeStart(period: Period, closes: readonly PricePoint[], today: string, isAsked: IsAsked): string | null {
  const end = period.to ?? today
  let before: string | null = null
  let last = period.from
  for (const { date } of closes) {
    if (date > end) break
    if (date <= period.from) {
      before = date
      continue
    }
    if (daysBetween(last, date) > MAX_HOLE_DAYS && !isAsked(last, date)) return last
    last = date
  }
  const isCovered = last !== period.from || (before !== null && daysBetween(before, period.from) <= MAX_HOLE_DAYS)
  const isOpen = !isCovered || (period.to !== null && daysBetween(last, end) > MAX_HOLE_DAYS)
  return isOpen && !isAsked(last, end) ? last : null
}

function earliest(...days: Array<string | null | undefined>): string | null {
  return days.reduce<string | null>((min, day) => (day && (min === null || day < min) ? day : min), null)
}

function firstHole(periods: readonly Period[], closes: readonly PricePoint[], today: string, isAsked: IsAsked): string | null {
  return earliest(...periods.map((period) => holeStart(period, closes, today, isAsked)))
}

function overlapStart(closes: readonly PricePoint[], today: string): string | null {
  const last = closes.at(-1)?.date
  // Yahoo dates a futures session in UTC, so the last close can be dated tomorrow.
  return last === undefined ? null : addDays(last > today ? today : last, -OVERLAP_DAYS)
}

function planStocks(p: VaultPayload, cryptoIds: ReadonlySet<string>, today: string): PricePlan {
  const records = p.transactions.filter((tx) => !cryptoIds.has(tx.accountId))
  const periods = periodsBySymbol(records, sharesDelta, SHARE_DUST)
  const cashEquivalents = cashEquivalentSymbols(records)

  for (const position of currentPositions(p)) {
    if (position.quantity <= SHARE_DUST) continue
    const symbol = position.symbol.toUpperCase()
    if (position.assetType === AssetType.CashEquivalent) cashEquivalents.add(symbol)
    // An older file can hold Positions that its records do not explain.
    const known = periods.get(symbol) ?? []
    if (!known.some((period) => period.to === null)) periods.set(symbol, [...known, { from: today, to: null }])
  }

  const plan: PricePlan = { needs: [], fromFile: [] }
  for (const [symbol, held] of periods) {
    if (cashEquivalents.has(symbol)) continue
    const isHeld = held.some((period) => period.to === null)
    const closes = p.priceHistory[symbol] ?? []
    if (hasNoPublicTicker(symbol)) {
      if (isHeld) plan.fromFile.push({ symbol, date: closes.at(-1)?.date ?? null })
      continue
    }
    const charted = held
      .filter((period) => period.to === null || period.to > BALANCE_HISTORY_START)
      .map((period) => ({ ...period, from: period.from < BALANCE_HISTORY_START ? BALANCE_HISTORY_START : period.from }))
    const hole = firstHole(charted, closes, today, askedDays(p.priceGaps?.[symbol], today))
    const from = earliest(hole, isHeld ? overlapStart(closes, today) : null)
    if (from !== null) plan.needs.push({ kind: 'stock', symbol, name: symbol, from, hole, held: isHeld, live: isHeld })
  }
  return plan
}

const SYNC_SOURCES = new Set<ImportSource>([ImportSource.COINBASE_SYNC, ImportSource.ETHERSCAN_SYNC])

/** Synced crypto records that have no USD price (a price read failed, or Yahoo had none then). */
export function unpricedSynced(p: VaultPayload, cryptoIds: ReadonlySet<string> = cryptoAccountIds(p)): Transaction[] {
  return p.transactions.filter((tx) => cryptoIds.has(tx.accountId) && SYNC_SOURCES.has(tx.importSource) && tx.symbol && !(tx.price > 0))
}

function planCoins(p: VaultPayload, cryptoIds: ReadonlySet<string>, today: string, incoming: ReadonlyMap<string, string>): PriceNeed[] {
  const records = p.transactions.filter((tx) => cryptoIds.has(tx.accountId))
  const periods = periodsBySymbol(records, coinsDelta, COIN_DUST)

  // Days that need a price of their own, by coin.
  const wanted = new Map<string, string>()
  const isAskedFor = (coin: string): IsAsked => askedDays(p.priceGaps?.[yahooSymbolFor(coin)], today)
  const want = (coin: string, date: string): void => {
    const day = date.slice(0, 10)
    if (!isAskedFor(coin)(day, day)) wanted.set(coin, earliest(wanted.get(coin), day)!)
  }
  for (const tx of unpricedSynced(p, cryptoIds)) want(tx.symbol.toUpperCase(), tx.date)
  for (const [coin, date] of incoming) want(coin.toUpperCase(), date)

  const worthless = new Set(p.worthlessCoins.map((coin) => coin.toUpperCase()))
  const needs: PriceNeed[] = []
  for (const coin of new Set([...periods.keys(), ...wanted.keys(), ...[...incoming.keys()].map((coin) => coin.toUpperCase())])) {
    if (worthless.has(coin)) continue
    const symbol = yahooSymbolFor(coin)
    const closes = p.priceHistory[symbol] ?? []
    const day = wanted.get(coin)
    const hasPriceOfDay = day !== undefined && closes.some((c) => c.date <= day && daysBetween(c.date, day) <= YAHOO_DAY_WINDOW)
    const held = periods.get(coin) ?? []
    // A coin of a new record may be held from now on.
    const isHeld = incoming.has(coin) || held.some((period) => period.to === null)
    const hole = earliest(firstHole(held, closes, today, isAskedFor(coin)), hasPriceOfDay ? null : day)
    const from = earliest(hole, isHeld ? overlapStart(closes, today) : null)
    if (from !== null) needs.push({ kind: 'coin', symbol, name: coin, from, hole, held: isHeld, live: false })
  }
  return needs
}

function planMetals(p: VaultPayload, today: string): PriceNeed[] {
  return heldMetals(p.assets).map((metal) => {
    const symbol = METAL_SYMBOLS[metal]
    const from = overlapStart(p.priceHistory[symbol] ?? [], today) ?? addDays(today, -FIRST_METAL_DAYS)
    return { kind: 'metal', symbol, name: METAL_LABELS[metal], from, hole: null, held: true, live: false }
  })
}

export function planPrices(p: VaultPayload, options: PlanOptions = {}): PricePlan {
  const today = options.today ?? todayISO()
  const cryptoIds = cryptoAccountIds(p)
  const stocks = planStocks(p, cryptoIds, today)
  return {
    needs: [...stocks.needs, ...planCoins(p, cryptoIds, today, options.incoming ?? new Map()), ...planMetals(p, today)],
    fromFile: stocks.fromFile,
  }
}
