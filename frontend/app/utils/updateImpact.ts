// ─────────────────────────────────────────────────────────────────────────────
// utils/updateImpact.ts
//
// What a set of typed values does to Net worth, before they are saved.
// ─────────────────────────────────────────────────────────────────────────────

import { formatCurrency } from '@/utils/format'
import { countedValue } from '@/utils/netWorth'

/** One typed value, with what the item is worth now and how much of it counts. */
export interface TypedChange {
  type: 'asset' | 'debt'
  /** The item's newest value; null when it has none. */
  lastValue: number | null
  lastDate: string | null
  value: number
  sharePct: number
  /** True for kinds shown under the total (money lent out, unvested stock): they do not move Net worth. */
  belowTotal: boolean
}

/**
 * How much the typed values move Net worth when they are saved with `date`.
 * Each item moves it by (new value - last value) x Share. Assets add, Debts subtract.
 * A value dated before the item's newest value does not change today's value, so it moves nothing.
 */
export function netWorthChange(changes: readonly TypedChange[], date: string): number {
  let total = 0
  for (const c of changes) {
    if (c.belowTotal) continue
    if (c.lastDate !== null && date < c.lastDate) continue
    const delta = countedValue(c.value, c.sharePct) - countedValue(c.lastValue ?? 0, c.sharePct)
    total += c.type === 'asset' ? delta : -delta
  }
  return Math.round(total * 100) / 100
}

/** A currency amount with its sign: `+$1,200.00`, `-$300.00`. Zero has no sign. */
export function formatSignedCurrency(value: number): string {
  if (value === 0) return formatCurrency(0)
  return `${value > 0 ? '+' : '-'}${formatCurrency(Math.abs(value))}`
}
