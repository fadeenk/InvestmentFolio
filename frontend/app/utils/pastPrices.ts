import type { Position, PricePoint, Transaction, VaultPayload } from '@/types/vault'
import { localDate } from '@/utils/netWorth'
import { computeStockLedger } from '@/utils/stockLedger'

export type PastPriceReader = (accountId: string, symbol: string, day: string) => number

interface CostHistory {
  records: Array<{ day: string; tx: Transaction }>
  costs: Map<string, number>
}

const keyOf = (accountId: string, symbol: string): string => `${accountId}::${symbol.toUpperCase()}`

function newestClose(closes: readonly PricePoint[], day: string): number {
  let low = 0
  let high = closes.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (closes[middle]!.date <= day) low = middle + 1
    else high = middle
  }
  return closes[low - 1]?.close ?? 0
}

export function createPastPriceReader(
  payload: VaultPayload,
  positions: readonly Position[],
  cashEquivalents: ReadonlySet<string>,
  today: string,
): PastPriceReader {
  const savedPrices = new Map(
    positions.filter(({ pricedOn }) => pricedOn).map((position) => [keyOf(position.accountId, position.symbol), position.currentPrice]),
  )
  const histories = new Map<string, CostHistory>()

  const historyOf = (accountId: string, symbol: string): CostHistory => {
    const key = keyOf(accountId, symbol)
    const known = histories.get(key)
    if (known) return known
    const records = payload.transactions
      .filter((tx) => tx.accountId === accountId && tx.symbol?.toUpperCase() === symbol)
      .map((tx) => ({ day: localDate(tx.date, today), tx }))
      .sort((a, b) => a.day.localeCompare(b.day))
    const history = { records, costs: new Map<string, number>() }
    histories.set(key, history)
    return history
  }

  const averageCostOn = (accountId: string, symbol: string, day: string): number => {
    const { records, costs } = historyOf(accountId, symbol)
    const lastDay = records.findLast((record) => record.day <= day)?.day
    if (lastDay === undefined) return 0
    const known = costs.get(lastDay)
    if (known !== undefined) return known
    const transactions = records.filter((record) => record.day <= lastDay).map(({ tx }) => tx)
    const [held] = computeStockLedger({ ...payload, transactions, positions: [], priceHistory: {} }, today).positions
    const cost = held?.currentPrice ?? 0
    costs.set(lastDay, cost)
    return cost
  }

  return (accountId, symbol, day) => {
    if (cashEquivalents.has(symbol)) return 1
    const closes = payload.priceHistory[symbol] ?? []
    if (closes.length > 0) return newestClose(closes, day)
    return savedPrices.get(keyOf(accountId, symbol)) ?? averageCostOn(accountId, symbol, day)
  }
}
