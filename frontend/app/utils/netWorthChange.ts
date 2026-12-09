// ─────────────────────────────────────────────────────────────────────────────
// utils/netWorthChange.ts
//
// How Net worth changed between two dates, and what moved it. Values come from
// buildNetWorth, so Share, closed items and items under the total follow the
// same rules as the totals and the history chart.
// ─────────────────────────────────────────────────────────────────────────────

import { ASSET_KIND_LABELS } from '@/utils/assetKinds'
import { formatCurrency } from '@/utils/format'
import { addDays, buildNetWorth, daysBetween, earliestDataDate, todayISO } from '@/utils/netWorth'
import type { NetWorthInput } from '@/utils/netWorth'

export type PresetKey = '2w' | '3m' | 'ytd' | '1y' | 'all'

export const PRESETS: readonly { key: PresetKey; label: string }[] = [
  { key: '2w', label: '2 weeks' },
  { key: '3m', label: '3 months' },
  { key: 'ytd', label: 'Year to date' },
  { key: '1y', label: '1 year' },
  { key: 'all', label: 'All' },
]

export interface DateRange {
  from: string
  to: string
}

const MOVER_LIMIT = 5

// ── Dates ─────────────────────────────────────────────────────────────────────

function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const target = m - 1 + months
  const year = y + Math.floor(target / 12)
  const month = ((target % 12) + 12) % 12
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(Math.min(d, lastDay)).padStart(2, '0')}`
}

/** The range a chip asks for. Its start can be before the first data date: buildNetWorthChange clamps it. */
export function presetRange(key: PresetKey, today: string, earliest: string | null): DateRange {
  switch (key) {
    case '2w':
      return { from: addDays(today, -14), to: today }
    case '3m':
      return { from: addMonths(today, -3), to: today }
    case 'ytd':
      // Year to date starts from the value at the end of last year.
      return { from: `${Number(today.slice(0, 4)) - 1}-12-31`, to: today }
    case '1y':
      return { from: addMonths(today, -12), to: today }
    case 'all':
      return { from: earliest ?? today, to: today }
  }
}

/** The date in `dates` closest to a chart timestamp (milliseconds); null when the list is empty. */
export function nearestDate(dates: readonly string[], ms: number): string | null {
  let best: string | null = null
  let bestGap = Infinity
  for (const date of dates) {
    const gap = Math.abs(Date.parse(date) - ms)
    if (gap < bestGap) {
      best = date
      bestGap = gap
    }
  }
  return best
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** `Dec 8`, or `Dec 8, 2025` when `withYear` is set. */
export function shortDate(date: string, withYear: boolean): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return `${MONTHS[m - 1]} ${d}${withYear ? `, ${y}` : ''}`
}

// ── Signed numbers ────────────────────────────────────────────────────────────

export function formatChangeCurrency(value: number): string {
  return value > 0 ? `+${formatCurrency(value)}` : formatCurrency(value === 0 ? 0 : value)
}

export function formatChangePercent(value: number | null): string {
  if (value === null) return '—'
  const text = `${Math.abs(value).toFixed(2)}%`
  if (value > 0) return `+${text}`
  return value < 0 ? `-${text}` : text
}

// ── The change ────────────────────────────────────────────────────────────────

export interface Delta {
  before: number
  after: number
  change: number
  /** Change as a share of the starting value; null when that value is 0. */
  pct: number | null
}

export interface ItemChange {
  /** `asset:<id>` or `debt:<id>`. */
  key: string
  type: 'asset' | 'debt'
  id: string
  name: string
  kindLabel: string
  /** Effect on Net worth: a Debt that went down is positive. */
  effect: number
}

export type ChangeStatus = 'ok' | 'no-data' | 'one-date'

export interface NetWorthChange {
  status: ChangeStatus
  /** The dates compared (the start is clamped to the first data date). */
  from: string
  to: string
  /** First date with a value; null when there is no data. */
  earliest: string | null
  /** True when the requested start was before the first data date. */
  startedBeforeData: boolean
  netWorth: Delta
  investable: Delta
  /** Items with the largest effect on Net worth, biggest first. Items under the total are left out. */
  movers: ItemChange[]
  /** Counted change of every Asset and Debt (a Debt as its effect on Net worth), by key. Zero is not listed. */
  byKey: Record<string, number>
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function delta(before: number, after: number): Delta {
  const change = round2(after - before)
  return { before, after, change, pct: before === 0 ? null : (change / Math.abs(before)) * 100 }
}

const NO_DELTA: Delta = { before: 0, after: 0, change: 0, pct: null }

export function buildNetWorthChange(input: NetWorthInput, range: DateRange, today: string = todayISO()): NetWorthChange {
  const earliest = earliestDataDate(input)
  const empty = (status: ChangeStatus, from: string, to: string): NetWorthChange => ({
    status,
    from,
    to,
    earliest,
    startedBeforeData: false,
    netWorth: NO_DELTA,
    investable: NO_DELTA,
    movers: [],
    byKey: {},
  })

  if (earliest === null || earliest > today) return empty('no-data', range.from, range.to)

  const [a, b] = range.from <= range.to ? [range.from, range.to] : [range.to, range.from]
  const startedBeforeData = a < earliest
  const from = startedBeforeData ? earliest : a
  const to = b > today ? today : b
  if (daysBetween(from, to) <= 0) return { ...empty('one-date', from, to), startedBeforeData }

  const start = buildNetWorth(input, from, today)
  const end = buildNetWorth(input, to, today)

  const byKey: Record<string, number> = {}
  const items: ItemChange[] = []
  const startAssets = new Map(start.assets.map((l) => [l.asset.id, l]))
  for (const line of end.assets) {
    const effect = round2(line.counted - (startAssets.get(line.asset.id)?.counted ?? 0))
    if (effect === 0) continue
    byKey[`asset:${line.asset.id}`] = effect
    if (line.belowTotal) continue
    items.push({
      key: `asset:${line.asset.id}`,
      type: 'asset',
      id: line.asset.id,
      name: line.asset.displayName,
      kindLabel: ASSET_KIND_LABELS[line.asset.kind],
      effect,
    })
  }
  const startDebts = new Map(start.debts.map((l) => [l.debt.id, l]))
  for (const line of end.debts) {
    const effect = round2((startDebts.get(line.debt.id)?.counted ?? 0) - line.counted)
    if (effect === 0) continue
    byKey[`debt:${line.debt.id}`] = effect
    items.push({ key: `debt:${line.debt.id}`, type: 'debt', id: line.debt.id, name: line.debt.displayName, kindLabel: 'Debt', effect })
  }
  items.sort((x, y) => Math.abs(y.effect) - Math.abs(x.effect) || x.name.localeCompare(y.name))

  return {
    status: 'ok',
    from,
    to,
    earliest,
    startedBeforeData,
    netWorth: delta(start.netWorth, end.netWorth),
    investable: delta(start.investable, end.investable),
    movers: items.slice(0, MOVER_LIMIT),
    byKey,
  }
}
