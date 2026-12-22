// Says why the cash of an investment account is below 0. A broker records a purchase on its order date, and takes the money some days later.

import { TransactionType } from '@/types/enums'
import type { Account, Transaction } from '@/types/vault'
import { addDays, localDate } from '@/utils/netWorth'
import { transactionCashDelta } from '@/utils/stockLedger'

/** A new T-bill is paid for up to 5 days after its order. A weekend can add 2. */
const SETTLE_DAYS = 7

function toCents(value: number): number {
  return Math.round(value * 100)
}

export function cashNote(account: Account, transactions: readonly Transaction[]): string | null {
  const gap = -toCents(account.cashBalance)
  if (gap <= 0) return null

  const records = transactions.filter((tx) => tx.accountId === account.id).map((tx) => ({ tx, day: localDate(tx.date, '1970-01-01') }))
  const newest = records.reduce((latest, { day }) => (day > latest ? day : latest), '1970-01-01')
  const from = addDays(newest, -SETTLE_DAYS)
  const bought = records.reduce((sum, { tx, day }) => (tx.type === TransactionType.Buy && day >= from ? sum - transactionCashDelta(tx) : sum), 0)
  return toCents(bought) >= gap ? 'Includes purchases that have not settled' : 'Cash is below 0. A record may be missing.'
}
