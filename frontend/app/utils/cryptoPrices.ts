// ─────────────────────────────────────────────────────────────────────────────
// utils/cryptoPrices.ts
//
// USD price of a coin on a date. Yahoo daily prices (symbol `BTC-USD`, saved in
// priceHistory) come first. A coin that Yahoo does not list falls back to the
// prices of the user's own trades. When both exist, the newer one wins.
// ─────────────────────────────────────────────────────────────────────────────

import { cryptoAccountIds } from '@/utils/accounts'
import { daysBetween, todayISO } from '@/utils/netWorth'
import { TransactionType } from '@/types/enums'
import type { VaultPayload } from '@/types/vault'

/** A price older than this many days is shown as "price is old". */
export const OLD_PRICE_DAYS = 7

/** A Yahoo close counts as "the price of the day" when it is at most this many days older (weekends, holidays). */
export const YAHOO_DAY_WINDOW = 3

export type PriceSource = 'yahoo' | 'trades' | 'none'

export interface PriceInfo {
  /** USD per coin. 0 for a worthless coin. */
  price: number
  /** Date of the price; null when there is none. */
  asOf: string | null
  source: PriceSource
  /** True when the newest price is more than OLD_PRICE_DAYS old. */
  isOld: boolean
  worthless: boolean
}

export interface PriceLookup {
  /** The newest price on or before `date` (0 when there is none). Ignores the worthless mark. */
  priceOn: (coin: string, date: string) => number
  /** The Yahoo close of the day: the newest Yahoo close on or before `date`, and no more than YAHOO_DAY_WINDOW days older. 0 when there is none. */
  yahooOn: (coin: string, date: string) => number
  /** Today's price and how fresh it is. */
  info: (coin: string) => PriceInfo
}

type PriceInput = Pick<VaultPayload, 'assets' | 'transactions' | 'priceHistory' | 'worthlessCoins'>

interface Point {
  date: string
  price: number
}

/** The Yahoo symbol of a coin. */
export function yahooSymbolFor(coin: string): string {
  return `${coin.trim().toUpperCase()}-USD`
}

/** The newest point on or before `date`, or undefined. `points` is sorted by date. */
function pointOn(points: readonly Point[], date: string): Point | undefined {
  let lo = 0
  let hi = points.length - 1
  let found: Point | undefined
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const point = points[mid]!
    if (point.date <= date) {
      found = point
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found
}

function sortedPoints(points: Point[]): Point[] {
  return points.sort((a, b) => a.date.localeCompare(b.date))
}

export function buildPriceLookup(payload: PriceInput, today: string = todayISO()): PriceLookup {
  const cryptoIds = cryptoAccountIds(payload)
  const worthless = new Set((payload.worthlessCoins ?? []).map((c) => c.toUpperCase()))

  const tradePoints = new Map<string, Point[]>()
  for (const tx of payload.transactions) {
    if (!cryptoIds.has(tx.accountId) || !tx.symbol || !(tx.price > 0)) continue
    // Transfers carry a price only to value the network fee, so they are not trades.
    if (tx.type === TransactionType.TRANSFER_IN || tx.type === TransactionType.TRANSFER_OUT) continue
    const coin = tx.symbol.toUpperCase()
    const list = tradePoints.get(coin) ?? []
    list.push({ date: tx.date.slice(0, 10), price: tx.price })
    tradePoints.set(coin, list)
  }
  for (const list of tradePoints.values()) sortedPoints(list)

  const yahooCache = new Map<string, Point[]>()
  function yahooPoints(coin: string): Point[] {
    const cached = yahooCache.get(coin)
    if (cached) return cached
    const points: Point[] = []
    for (const p of payload.priceHistory[yahooSymbolFor(coin)] ?? []) {
      if (typeof p.close === 'number' && p.close > 0) points.push({ date: p.date, price: p.close })
    }
    yahooCache.set(coin, sortedPoints(points))
    return yahooCache.get(coin)!
  }

  function newest(coin: string, date: string): { point: Point; source: PriceSource } | null {
    const fromYahoo = pointOn(yahooPoints(coin), date)
    const fromTrades = pointOn(tradePoints.get(coin) ?? [], date)
    if (fromYahoo && (!fromTrades || fromYahoo.date >= fromTrades.date)) return { point: fromYahoo, source: 'yahoo' }
    if (fromTrades) return { point: fromTrades, source: 'trades' }
    return null
  }

  return {
    priceOn(coin, date) {
      return newest(coin.toUpperCase(), date.slice(0, 10))?.point.price ?? 0
    },
    yahooOn(coin, date) {
      const day = date.slice(0, 10)
      const point = pointOn(yahooPoints(coin.toUpperCase()), day)
      return point && daysBetween(point.date, day) <= YAHOO_DAY_WINDOW ? point.price : 0
    },
    info(coin) {
      const symbol = coin.toUpperCase()
      if (worthless.has(symbol)) return { price: 0, asOf: null, source: 'none', isOld: false, worthless: true }
      const found = newest(symbol, today)
      if (!found) return { price: 0, asOf: null, source: 'none', isOld: false, worthless: false }
      return {
        price: found.point.price,
        asOf: found.point.date,
        source: found.source,
        isOld: daysBetween(found.point.date, today) > OLD_PRICE_DAYS,
        worthless: false,
      }
    },
  }
}
