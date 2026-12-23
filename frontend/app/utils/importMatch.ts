import { ImportSource, TransactionType } from '@/types/enums'
import type { Transaction } from '@/types/vault'
import { isTreasuryBill } from '@/utils/treasuryBills'

/** A record from a file, before the vault gives it an id and an import time. */
export type NewTransaction = Omit<Transaction, 'id' | 'importedAt'>

type KeyOf = (t: NewTransaction) => string | null

/** What makes 2 rows the same row. A row of a kind that older builds saved in another form gets one key for all its forms. */
const rowKey: KeyOf = (t) => {
  const base = [t.accountId, t.date, (t.symbol ?? '').trim().toUpperCase()]
  // The user's answer can change the type of a security transfer, so the sign of the file's quantity gives the direction.
  if (t.securityTransfer && t.quantity) return [...base, 'shares', t.quantity].join('|')
  if (!t.quantity) {
    // An older build saved a cash-only transfer as a Buy at its signed amount.
    if (t.type === TransactionType.TRANSFER_IN || t.type === TransactionType.Buy) return [...base, 'cash', t.price].join('|')
    if (t.type === TransactionType.TRANSFER_OUT) return [...base, 'cash', -t.price].join('|')
  }
  // An older build saved some bill prices per $100. A price per $1 is never above 1.5.
  const price = isTreasuryBill(t.description) && t.price > 1.5 ? t.price / 100 : t.price
  return [...base, t.type, String(t.quantity), price.toFixed(8)].join('|')
}

/** A bill without its price: an older build could save a wrong one. */
const billKey: KeyOf = (t) =>
  isTreasuryBill(t.description) ? [t.accountId, t.date, (t.symbol ?? '').trim().toUpperCase(), t.type, t.quantity].join('|') : null

/** Pair each row with one saved record that has the same key. Returns the rows and the records that are left. */
function pairOff(saved: readonly NewTransaction[], rows: readonly NewTransaction[], keyOf: KeyOf): { saved: NewTransaction[]; rows: NewTransaction[] } {
  const wanted = new Map<string, number>()
  for (const row of rows) {
    const key = keyOf(row)
    if (key !== null) wanted.set(key, (wanted.get(key) ?? 0) + 1)
  }
  const found = new Map<string, number>()
  const savedLeft = saved.filter((t) => {
    const key = keyOf(t)
    if (key === null || (found.get(key) ?? 0) >= (wanted.get(key) ?? 0)) return true
    found.set(key, (found.get(key) ?? 0) + 1)
    return false
  })
  const rowsLeft = rows.filter((row) => {
    const key = keyOf(row)
    const left = key === null ? 0 : (found.get(key) ?? 0)
    if (left === 0) return true
    found.set(key!, left - 1)
    return false
  })
  return { saved: savedLeft, rows: rowsLeft }
}

/**
 * The rows of a file that the vault does not have yet, in file order. A broker can send the same row 2 times for 2 real
 * trades, so rows are counted: each saved record covers one row of the file. A row with a source id is compared by that
 * id only. Records that the user typed are not compared.
 */
export function newRows(saved: readonly NewTransaction[], incoming: readonly NewTransaction[]): NewTransaction[] {
  const savedIds = new Set(saved.map((t) => t.externalId).filter(Boolean))
  const exact = pairOff(
    saved.filter((t) => t.importSource !== ImportSource.MANUAL),
    incoming.filter((t) => !t.externalId),
    rowKey,
  )
  const isNew = new Set(pairOff(exact.saved, exact.rows, billKey).rows)
  return incoming.filter((t) => (t.externalId ? !savedIds.has(t.externalId) : isNew.has(t)))
}
