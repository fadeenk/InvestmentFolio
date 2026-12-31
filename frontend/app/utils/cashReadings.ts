import { AssetKind, ValuationMode } from '@/types/enums'
import type { Account, Asset, CashReading, Transaction } from '@/types/vault'
import { localDate } from '@/utils/netWorth'
import { transactionCashDelta } from '@/utils/stockLedger'

export interface CashMovement {
  day: string
  delta: number
}

function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100 + 0
}

export function hasCashReadings(asset: Asset): asset is Account {
  return asset.valuationMode === ValuationMode.Calculated && (asset.kind === AssetKind.Investment || asset.kind === AssetKind.Crypto)
}

export function readingsOf(account: Account): CashReading[] | undefined {
  return hasCashReadings(account) ? account.cashReadings : undefined
}

export function cashReadingOn(account: Pick<Account, 'cashReadings'>, date: string): CashReading | undefined {
  return account.cashReadings?.findLast((reading) => reading.date <= date)
}

export function withCashReading(readings: readonly CashReading[] | undefined, reading: CashReading): CashReading[] {
  return [...(readings ?? []).filter(({ date }) => date !== reading.date), reading].sort((a, b) => a.date.localeCompare(b.date))
}

export function cashMovements(account: Pick<Account, 'id' | 'kind'>, transactions: readonly Transaction[], today: string): CashMovement[] {
  if (account.kind === AssetKind.Crypto) return []
  return transactions.filter((tx) => tx.accountId === account.id).map((tx) => ({ day: localDate(tx.date, today), delta: transactionCashDelta(tx) }))
}

export function createUnroundedCashReader(readings: readonly CashReading[] | undefined, movements: readonly CashMovement[]): (day: string) => number {
  const sorted = [...movements].sort((a, b) => a.day.localeCompare(b.day))
  const totals: number[] = [0]
  for (const { delta } of sorted) totals.push(totals.at(-1)! + delta)

  const recordedUntil = (day: string): number => {
    let low = 0
    let high = sorted.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (sorted[middle]!.day <= day) low = middle + 1
      else high = middle
    }
    return totals[low]!
  }

  return (day) => {
    const reading = readings?.findLast(({ date }) => date <= day)
    const recorded = recordedUntil(day)
    return reading ? reading.amount + recorded - recordedUntil(reading.date) : recorded
  }
}

export function createCashReader(readings: readonly CashReading[] | undefined, movements: readonly CashMovement[]): (day: string) => number {
  const cashOn = createUnroundedCashReader(readings, movements)
  return (day) => roundCurrency(cashOn(day))
}
