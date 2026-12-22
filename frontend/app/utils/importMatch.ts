import { ImportSource } from '@/types/enums'
import type { Transaction } from '@/types/vault'

/** A record from a file, before the vault gives it an id and an import time. */
export type NewTransaction = Omit<Transaction, 'id' | 'importedAt'>

function rowKey(t: NewTransaction): string {
  const symbol = (t.symbol ?? '').trim().toUpperCase()
  return [t.accountId, t.date, t.type, symbol, String(t.quantity), String(t.price)].join('|')
}

/**
 * The rows of a file that the vault does not have yet, in file order. A broker can send the same row 2 times for 2 real
 * trades, so rows are counted: each saved record covers one row of the file. A row with a source id is compared by that
 * id only. Records that the user typed are not compared.
 */
export function newRows(saved: readonly Transaction[], incoming: readonly NewTransaction[]): NewTransaction[] {
  const savedIds = new Set(saved.map((t) => t.externalId).filter(Boolean))
  const unused = new Map<string, number>()
  for (const t of saved) {
    if (t.importSource === ImportSource.MANUAL) continue
    const key = rowKey(t)
    unused.set(key, (unused.get(key) ?? 0) + 1)
  }

  return incoming.filter((t) => {
    if (t.externalId) return !savedIds.has(t.externalId)
    const key = rowKey(t)
    const left = unused.get(key) ?? 0
    if (left === 0) return true
    unused.set(key, left - 1)
    return false
  })
}
