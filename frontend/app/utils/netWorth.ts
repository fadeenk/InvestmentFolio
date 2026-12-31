// ─────────────────────────────────────────────────────────────────────────────
// utils/netWorth.ts
//
// Pure functions that turn Assets, Debts, Owners and Valuations into values,
// totals, lists and a history series. History is calculated on demand from
// dated Valuations and price-based balance history: no snapshots are saved.
// ─────────────────────────────────────────────────────────────────────────────

import { ValuationMode } from '@/types/enums'
import type { Asset, Debt, Owner, Valuation, VaultPayload } from '@/types/vault'
import { ASSET_KIND_LABELS, KIND_ORDER, isAccountAsset, isBelowTotalKind } from '@/utils/assetKinds'
import { firstMetalCloseDate, metalOf, metalValueOn } from '@/utils/metals'

/** The part of the payload that net worth needs. */
export type NetWorthInput = Pick<VaultPayload, 'owners' | 'assets' | 'debts' | 'valuations'> & Partial<Pick<VaultPayload, 'priceHistory'>>

export type ValuationIndex = Map<string, Valuation[]>

// ── Dates ─────────────────────────────────────────────────────────────────────

export function todayISO(now: Date = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** The local calendar date (YYYY-MM-DD) of a timestamp, or `fallback` when the timestamp is not a date. */
export function localDate(timestamp: string, fallback: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(timestamp)) return timestamp
  const parsed = new Date(timestamp)
  return Number.isNaN(parsed.getTime()) ? fallback : todayISO(parsed)
}

function toUtcMs(date: string): number {
  // Without `split`, because a Sync of a large file reads more than 100,000 dates.
  if (date[4] === '-' && date[7] === '-') return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)))
  const [y, m, d] = date.slice(0, 10).split('-').map(Number)
  return Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)
}

export function addDays(date: string, days: number): string {
  return new Date(toUtcMs(date) + days * 86_400_000).toISOString().slice(0, 10)
}

export function daysBetween(from: string, to: string): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / 86_400_000)
}

// ── Valuation lookup ──────────────────────────────────────────────────────────

/** Group Valuations by item id, oldest first. Build once, then reuse for many dates. */
export function buildValuationIndex(valuations: readonly Valuation[]): ValuationIndex {
  const index: ValuationIndex = new Map()
  for (const v of valuations) {
    const list = index.get(v.itemId)
    if (list) list.push(v)
    else index.set(v.itemId, [v])
  }
  for (const list of index.values()) list.sort((a, b) => a.date.localeCompare(b.date))
  return index
}

/** The latest Valuation of an item on or before `date` (no limit when `date` is omitted). */
export function latestValuation(index: ValuationIndex, itemId: string, date?: string): Valuation | undefined {
  const list = index.get(itemId)
  if (!list) return undefined
  for (let i = list.length - 1; i >= 0; i--) {
    const v = list[i]!
    if (date === undefined || v.date <= date) return v
  }
  return undefined
}

// ── Values on a date ──────────────────────────────────────────────────────────

function isClosedOn(item: { closedOn: string | null }, date: string): boolean {
  return item.closedOn !== null && date >= item.closedOn
}

interface ValueResult {
  value: number
  /** Date the value was set or last calculated; null when there is no value. */
  asOf: string | null
}

const NO_VALUE: ValueResult = { value: 0, asOf: null }

/** A date after every close, so a lookup finds the newest one. */
const NEWEST_CLOSE = '9999-12-31'

export function assetValueOn(asset: Asset, date: string, index: ValuationIndex, today: string, priceHistory?: VaultPayload['priceHistory']): ValueResult {
  if (isClosedOn(asset, date)) return NO_VALUE

  // A precious-metals Asset with a weight is priced from the saved metal prices; before the first price it falls back to typed Valuations.
  // For today it uses the newest saved close, even one dated tomorrow: Yahoo dates a futures session in UTC.
  // Before its purchase date a weighed item is not priced either.
  const holding = asset.valuationMode === ValuationMode.Calculated ? metalOf(asset) : undefined
  const purchasedOn = isAccountAsset(asset) ? undefined : asset.purchasedOn
  if (holding && (purchasedOn === undefined || date >= purchasedOn)) {
    const priced = metalValueOn(holding, date >= today ? NEWEST_CLOSE : date, priceHistory)
    if (priced) return { value: priced.value, asOf: priced.asOf > today ? today : priced.asOf }
  }

  if (asset.valuationMode === ValuationMode.Calculated && isAccountAsset(asset)) {
    if (date >= today) {
      return { value: asset.currentBalance, asOf: localDate(asset.lastUpdatedAt, today) }
    }
    const history = asset.balanceHistory ?? []
    for (let i = history.length - 1; i >= 0; i--) {
      const point = history[i]!
      if (point.date <= date) return { value: point.balance, asOf: point.date }
    }
    // No calculated history that early: fall back to typed Valuations.
  }

  const v = latestValuation(index, asset.id, date)
  return v ? { value: v.value, asOf: v.date } : NO_VALUE
}

export function debtValueOn(debt: Debt, date: string, index: ValuationIndex): ValueResult {
  if (isClosedOn(debt, date)) return NO_VALUE
  const v = latestValuation(index, debt.id, date)
  return v ? { value: v.value, asOf: v.date } : NO_VALUE
}

/** Value × Share, rounded to cents. */
export function countedValue(value: number, sharePct: number): number {
  return Math.round(value * sharePct) / 100
}

// ── Snapshot of everything on one date ────────────────────────────────────────

export interface AssetLine {
  asset: Asset
  ownerName: string
  /** Full value (before Share). */
  value: number
  /** Value × Share. */
  counted: number
  asOf: string | null
  isClosed: boolean
  /** True for kinds shown under the total. */
  belowTotal: boolean
  /** Asset counted value minus its linked Debts' counted value; null when no Debt links to it. */
  equity: number | null
  linkedDebtIds: string[]
}

export interface DebtLine {
  debt: Debt
  ownerName: string
  value: number
  counted: number
  asOf: string | null
  isClosed: boolean
  linkedAssetName: string | null
}

export interface NetWorthSnapshot {
  date: string
  assets: AssetLine[]
  debts: DebtLine[]
  /** Counted value of all Assets that are in the total. */
  assetTotal: number
  /** Counted value of all Debts. */
  debtTotal: number
  netWorth: number
  investable: number
  /** Counted value of Assets shown under the total. */
  belowTotal: number
}

interface Totals {
  assetTotal: number
  debtTotal: number
  netWorth: number
  investable: number
  belowTotal: number
}

export function totalsOn(input: NetWorthInput, index: ValuationIndex, date: string, today: string): Totals {
  let assetTotal = 0
  let investable = 0
  let belowTotal = 0
  for (const asset of input.assets) {
    const { value } = assetValueOn(asset, date, index, today, input.priceHistory)
    const counted = countedValue(value, asset.sharePct)
    if (isBelowTotalKind(asset.kind)) {
      belowTotal += counted
      continue
    }
    assetTotal += counted
    if (asset.investable) investable += counted
  }
  let debtTotal = 0
  for (const debt of input.debts) {
    debtTotal += countedValue(debtValueOn(debt, date, index).value, debt.sharePct)
  }
  return {
    assetTotal: round2(assetTotal),
    debtTotal: round2(debtTotal),
    netWorth: round2(assetTotal - debtTotal),
    investable: round2(investable),
    belowTotal: round2(belowTotal),
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

export function buildNetWorth(input: NetWorthInput, date: string, today: string = todayISO()): NetWorthSnapshot {
  const index = buildValuationIndex(input.valuations)
  const ownerNames = new Map(input.owners.map((o: Owner) => [o.id, o.name]))
  const assetsById = new Map(input.assets.map((a) => [a.id, a]))

  const debtLines: DebtLine[] = input.debts.map((debt) => {
    const { value, asOf } = debtValueOn(debt, date, index)
    return {
      debt,
      ownerName: ownerNames.get(debt.ownerId) ?? 'Unknown',
      value,
      counted: countedValue(value, debt.sharePct),
      asOf,
      isClosed: isClosedOn(debt, date),
      linkedAssetName: debt.linkedAssetId ? (assetsById.get(debt.linkedAssetId)?.displayName ?? null) : null,
    }
  })

  const assetLines: AssetLine[] = input.assets.map((asset) => {
    const { value, asOf } = assetValueOn(asset, date, index, today, input.priceHistory)
    const counted = countedValue(value, asset.sharePct)
    const linked = debtLines.filter((d) => d.debt.linkedAssetId === asset.id)
    return {
      asset,
      ownerName: ownerNames.get(asset.ownerId) ?? 'Unknown',
      value,
      counted,
      asOf,
      isClosed: isClosedOn(asset, date),
      belowTotal: isBelowTotalKind(asset.kind),
      equity: linked.length > 0 ? round2(counted - linked.reduce((s, d) => s + d.counted, 0)) : null,
      linkedDebtIds: linked.map((d) => d.debt.id),
    }
  })

  return { date, assets: assetLines, debts: debtLines, ...totalsOn(input, index, date, today) }
}

// ── History series ────────────────────────────────────────────────────────────

export interface NetWorthPoint {
  date: string
  netWorth: number
  investable: number
}

/** Earliest date that has a Valuation or a calculated balance, or null when there is none. */
export function earliestDataDate(input: NetWorthInput): string | null {
  const dates: string[] = input.valuations.map((v) => v.date)
  for (const asset of input.assets) {
    const first = isAccountAsset(asset) && asset.valuationMode === ValuationMode.Calculated ? asset.balanceHistory?.[0]?.date : undefined
    if (first) dates.push(first)
    const holding = asset.valuationMode === ValuationMode.Calculated ? metalOf(asset) : undefined
    const firstClose = holding ? firstMetalCloseDate(input.priceHistory, holding.metal) : null
    if (firstClose) dates.push(firstClose)
  }
  if (dates.length === 0) return null
  return dates.reduce((min, d) => (d < min ? d : min))
}

/**
 * Net worth and Investable assets over time, sampled evenly (at most `maxPoints` points, always ending on `today`).
 * Returns an empty list when there is no dated data.
 */
export function buildNetWorthSeries(input: NetWorthInput, today: string = todayISO(), maxPoints = 120, from?: string): NetWorthPoint[] {
  const start = from ?? earliestDataDate(input)
  if (!start || start > today) return []

  const index = buildValuationIndex(input.valuations)
  const span = daysBetween(start, today)
  const step = Math.max(1, Math.ceil(span / Math.max(1, maxPoints - 1)))

  const dates: string[] = []
  for (let offset = 0; offset < span; offset += step) dates.push(addDays(start, offset))
  dates.push(today)

  return dates.map((date) => {
    const t = totalsOn(input, index, date, today)
    return { date, netWorth: t.netWorth, investable: t.investable }
  })
}

// ── Update balances rows ──────────────────────────────────────────────────────

export interface UpdateRow {
  key: string
  type: 'asset' | 'debt'
  id: string
  name: string
  kindLabel: string
  ownerName: string
  /** Latest typed value, or null when the item has none. */
  lastValue: number | null
  lastDate: string | null
  /** Days since the latest value; null when the item has none. */
  ageDays: number | null
}

/** Every typed, open Asset and Debt, in list order: Assets by kind, then Debts. */
export function buildUpdateRows(input: NetWorthInput, today: string = todayISO()): UpdateRow[] {
  const index = buildValuationIndex(input.valuations)
  const ownerNames = new Map(input.owners.map((o: Owner) => [o.id, o.name]))

  const rowFor = (type: 'asset' | 'debt', id: string, name: string, kindLabel: string, ownerId: string): UpdateRow => {
    const latest = latestValuation(index, id)
    return {
      key: `${type}:${id}`,
      type,
      id,
      name,
      kindLabel,
      ownerName: ownerNames.get(ownerId) ?? 'Unknown',
      lastValue: latest ? latest.value : null,
      lastDate: latest ? latest.date : null,
      ageDays: latest ? Math.max(0, daysBetween(latest.date, today)) : null,
    }
  }

  const assetRows = input.assets
    .filter((a) => a.valuationMode === ValuationMode.Typed && a.closedOn === null)
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.displayName.localeCompare(b.displayName))
    .map((a) => rowFor('asset', a.id, a.displayName, ASSET_KIND_LABELS[a.kind], a.ownerId))

  const debtRows = input.debts
    .filter((d) => d.closedOn === null)
    .sort((a, b) => a.displayName.localeCompare(b.displayName))
    .map((d) => rowFor('debt', d.id, d.displayName, 'Debt', d.ownerId))

  return [...assetRows, ...debtRows]
}
