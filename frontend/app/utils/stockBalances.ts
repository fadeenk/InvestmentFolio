// ─────────────────────────────────────────────────────────────────────────────
// utils/stockBalances.ts
//
// Puts prices on the Positions of the stock accounts, and calculates their
// balances. After it, a balance is the sum of the account's Positions plus its
// cash. The crypto accounts follow utils/cryptoLedger.ts.
// ─────────────────────────────────────────────────────────────────────────────

import { AssetKind, AssetType, ValuationMode } from '@/types/enums'
import type { BalancePoint, Position, Transaction, VaultPayload } from '@/types/vault'
import { accountsOf, cryptoAccountIds } from '@/utils/accounts'
import { cashMovements, cashReadingOn, createUnroundedCashReader, readingsOf } from '@/utils/cashReadings'
import { addDays, localDate, todayISO } from '@/utils/netWorth'
import { positionCost, positionGain } from '@/utils/positionCost'
import type { LivePrice } from '@/utils/priceReader'
import { cashEquivalentSymbols, refreshLotValues, sharesDelta } from '@/utils/stockLedger'

/** The first day of the balance history. No stock needs an older close. */
export const BALANCE_HISTORY_START = '2026-06-01'

function roundCurrency(value: number): number {
  // Adding 0 turns a rounded -0 into 0, so a balance that nets to nothing does not show as "-$0.00".
  return Math.round(value * 100) / 100 + 0
}

/** The symbols that the records of the stock accounts make worth $1 a share. */
function cashEquivalentsOf(payload: VaultPayload): Set<string> {
  const cryptoIds = cryptoAccountIds(payload)
  return cashEquivalentSymbols(payload.transactions.filter((tx) => !cryptoIds.has(tx.accountId)))
}

/** The Positions of the stock accounts. An older file can hold several snapshots of one: the newest counts. */
export function currentPositions(payload: VaultPayload): Position[] {
  const cryptoIds = cryptoAccountIds(payload)
  const newest = new Map<string, Position>()
  for (const position of payload.positions) {
    if (cryptoIds.has(position.accountId)) continue
    const key = `${position.accountId}::${position.symbol.toUpperCase()}`
    if ((position.snapshotAt ?? '') >= (newest.get(key)?.snapshotAt ?? '')) newest.set(key, position)
  }
  return [...newest.values()]
}

/** The price that a Position takes now, or null when nothing newer than its own is known. */
function newPriceOf(position: Position, payload: VaultPayload, live: ReadonlyMap<string, LivePrice>): (Partial<LivePrice> & Omit<LivePrice, 'date'>) | null {
  if (position.assetType === AssetType.CashEquivalent) return { price: 1, previousClose: 1 }
  const symbol = position.symbol.toUpperCase()
  const now = live.get(symbol)
  if (now) return now
  const closes = payload.priceHistory[symbol] ?? []
  const last = closes.at(-1)
  const pricedOn = position.pricedOn ?? ''
  if (!last || last.date < pricedOn) return null
  // A price of the same day that differs came later than the close was read.
  if (last.date === pricedOn && roundCurrency(last.close) !== position.currentPrice) return null
  return { price: last.close, previousClose: closes.at(-2)?.close ?? last.close, date: last.date }
}

/** Give the Positions and open lots of the stock accounts the prices of `live`, else their newest close. */
export function applyLivePrices(payload: VaultPayload, live: ReadonlyMap<string, LivePrice>, today: string = todayISO()): void {
  const positions = currentPositions(payload)
  const cashEquivalents = cashEquivalentsOf(payload)
  let isChanged = false
  for (const position of positions) {
    // A file can hold a Position that got its kind from an older rule.
    if (cashEquivalents.has(position.symbol.toUpperCase()) && position.assetType !== AssetType.CashEquivalent) {
      position.assetType = AssetType.CashEquivalent
      isChanged = true
    }
    const next = newPriceOf(position, payload, live)
    if (!next) continue
    const { price, previousClose, date } = next
    const cost = positionCost(position)
    const gain = positionGain(position, price)
    const values: Partial<Position> = {
      currentPrice: roundCurrency(price),
      marketValue: roundCurrency(position.quantity * price),
      unrealizedGainLoss: roundCurrency(gain),
      unrealizedGainLossPct: cost > 0 ? roundCurrency((gain / cost) * 100) : 0,
      dayGainLoss: roundCurrency((price - previousClose) * position.quantity),
      dayGainLossPct: previousClose > 0 ? roundCurrency(((price - previousClose) / previousClose) * 100) : 0,
      ...(date ? { pricedOn: date } : {}),
    }
    if ((Object.keys(values) as Array<keyof Position>).every((key) => position[key] === values[key])) continue
    Object.assign(position, values)
    isChanged = true
  }
  // The Positions of one day carry one time, so a sum by snapshot day never misses a part.
  if (isChanged) {
    const now = new Date().toISOString()
    for (const position of positions) position.snapshotAt = now
  }
  refreshLotValues(payload, today)
}

function weekdaysUntil(today: string): string[] {
  const days: string[] = []
  for (let day = BALANCE_HISTORY_START; day <= today; day = addDays(day, 1)) {
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
    if (weekday !== 0 && weekday !== 6) days.push(day)
  }
  return days
}

/** Closes by day. The days must be asked in order: each symbol keeps its place in the list. */
function closeReader(payload: VaultPayload, cashEquivalents: ReadonlySet<string>, positions: readonly Position[]): (symbol: string, day: string) => number {
  const places = new Map<string, number>()
  const prices = new Map(positions.map((p) => [p.symbol.toUpperCase(), p.currentPrice]))
  return (symbol, day) => {
    if (cashEquivalents.has(symbol)) return 1
    const closes = payload.priceHistory[symbol] ?? []
    // With no close at all, the price of the Position is the only one there is.
    if (closes.length === 0) return prices.get(symbol) ?? 0
    let next = places.get(symbol) ?? 0
    while (next < closes.length && closes[next]!.date <= day) next++
    places.set(symbol, next)
    return next > 0 ? closes[next - 1]!.close : 0
  }
}

function keepTypedBalance(history: readonly BalancePoint[], balance: number, day: string | undefined, today: string): BalancePoint[] {
  const isMarkedOnWeekend = history.some((point) => day !== undefined && point.date > day && point.date <= today)
  return day === undefined || isMarkedOnWeekend ? [...history] : [...history.filter((point) => point.date < day), { date: day, balance }]
}

export function generateBalanceHistories(payload: VaultPayload, today: string = todayISO()): void {
  const days = weekdaysUntil(today)
  const cashEquivalents = cashEquivalentsOf(payload)

  const recordsByAccount = new Map<string, Array<{ day: string; tx: Transaction }>>()
  for (const tx of payload.transactions) {
    const list = recordsByAccount.get(tx.accountId) ?? []
    list.push({ day: localDate(tx.date, today), tx })
    recordsByAccount.set(tx.accountId, list)
  }
  const allPositions = currentPositions(payload)

  for (const account of accountsOf(payload)) {
    if (account.valuationMode === ValuationMode.Typed || account.kind === AssetKind.Crypto) continue
    const records = (recordsByAccount.get(account.id) ?? []).sort((a, b) => a.day.localeCompare(b.day))
    const positions = allPositions.filter((position) => position.accountId === account.id)
    const cashReadings = readingsOf(account)
    const isEmpty = records.length === 0 && positions.length === 0
    if (isEmpty && !cashReadingOn({ cashReadings }, today)) {
      account.balanceHistory = keepTypedBalance(account.balanceHistory ?? [], account.currentBalance, days.at(-1), today)
      continue
    }
    const firstReading = cashReadings?.[0]?.date ?? ''
    const saved = isEmpty ? (account.balanceHistory ?? []).filter((point) => point.date < firstReading) : []
    const cashOn = createUnroundedCashReader(cashReadings, cashMovements(account, payload.transactions, today))

    const closeOn = closeReader(payload, cashEquivalents, positions)
    const shares = new Map<string, number>()
    let next = 0
    const countUntil = (day: string): void => {
      while (next < records.length && records[next]!.day <= day) {
        const { tx } = records[next++]!
        const symbol = tx.symbol?.toUpperCase() ?? ''
        const change = symbol ? sharesDelta(tx) : 0
        if (change !== 0) shares.set(symbol, (shares.get(symbol) ?? 0) + change)
      }
    }

    const calculated = (isEmpty ? days.filter((day) => day >= firstReading) : days).map((date) => {
      countUntil(date)
      let value = 0
      for (const [symbol, quantity] of shares) if (quantity > 0) value += quantity * closeOn(symbol, date)
      return { date, balance: roundCurrency(cashOn(date) + value) }
    })
    const history = [...saved, ...calculated]

    const before = account.currentBalance
    account.cashBalance = roundCurrency(cashOn(today))
    account.currentBalance = roundCurrency(positions.reduce((sum, p) => sum + p.marketValue, account.cashBalance))
    if (account.currentBalance !== before) account.lastUpdatedAt = new Date().toISOString()
    const last = history.at(-1)
    if (last?.date === today) last.balance = account.currentBalance
    account.balanceHistory = history
  }
}
