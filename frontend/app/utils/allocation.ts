// ─────────────────────────────────────────────────────────────────────────────
// utils/allocation.ts
//
// The breakdowns of the net-worth spec (sections 7 and 13): asset class, stock
// details, tax treatment, liquidity, where held and Owner. Pure functions: they
// read a payload and return rows that the page and the charts show.
// ─────────────────────────────────────────────────────────────────────────────

import { AccountType, AllocationClass, AssetKind, AssetType, Liquidity, ValuationMode, TaxTreatment } from '@/types/enums'
import type { Account, Asset, FundProfile, Position, VaultPayload } from '@/types/vault'
import { isAccountAsset } from '@/utils/assetKinds'
import { institutionName } from '@/utils/insurance'
import { UNKNOWN, addScaled, bump, compose, emptyComposition, lookThroughSymbols, normalizeSymbol } from '@/utils/fundComposition'
import type { Bucket, Composition } from '@/utils/fundComposition'
import {
  CLASS_LABELS,
  CLASS_ORDER,
  LIQUIDITY_LABELS,
  LIQUIDITY_ORDER,
  REGION_LABELS,
  REGION_ORDER,
  SECTOR_LABELS,
  SECTOR_ORDER,
  SIZE_LABELS,
  SIZE_ORDER,
  TAX_LABELS,
  TAX_ORDER,
} from '@/utils/fundTables'
import { buildNetWorth, daysBetween, todayISO } from '@/utils/netWorth'
import type { AssetLine } from '@/utils/netWorth'
import { hasNoPublicTicker } from '@/utils/vestwell'

/** The part of the payload that the breakdowns need. */
export type AllocationInput = Pick<VaultPayload, 'owners' | 'assets' | 'debts' | 'valuations' | 'positions' | 'fundData' | 'fundOverrides'> &
  Partial<Pick<VaultPayload, 'priceHistory'>>

export interface AllocationOptions {
  investableOnly?: boolean
  subtractLinkedDebts?: boolean
  valuesOn?: string
  today?: string
}

/** Fund data older than this is stale (spec 13.4). */
export const FUND_DATA_MAX_AGE_DAYS = 30

export interface BreakdownRow {
  key: string
  label: string
  value: number
  /** Percent of the breakdown total (0 to 100). */
  pct: number
  /** The holdings and Assets in this row, largest first. */
  sources?: BreakdownSource[]
}

export interface BreakdownSource {
  /** A holding is "SYMBOL · account name"; a whole Asset is its name. */
  label: string
  value: number
}

export interface HeldGroup {
  institution: string
  value: number
  pct: number
  accounts: BreakdownRow[]
}

export type FundStatus = 'data' | 'stale' | 'override' | 'missing'

/** One holding (one symbol, all accounts together) for the Funds table. */
export interface FundRow {
  symbol: string
  name: string | null
  category: string | null
  value: number
  /** The part of `value` that has no class yet. */
  unclassifiedValue: number
  status: FundStatus
  /** ISO time the fund data was read; null with no data. */
  fetchedAt: string | null
  topClass: AllocationClass
  hasOverride: boolean
}

export interface Breakdowns {
  total: number
  assetClass: BreakdownRow[]
  /** Stock details cover the stock in the US and International stock classes. */
  stockTotal: number
  region: BreakdownRow[]
  size: BreakdownRow[]
  sector: BreakdownRow[]
  tax: BreakdownRow[]
  liquidity: BreakdownRow[]
  owner: BreakdownRow[]
  held: HeldGroup[]
  funds: FundRow[]
  /** Value with no class yet (funds with no data, typed accounts with no Positions). */
  unclassifiedValue: number
  /** Oldest read time among the fund data in use; null when none is used. */
  oldestFundData: string | null
}

// ── Sorting an Asset ──────────────────────────────────────────────────────────

export const HELD_DIRECTLY = 'Held directly'
const NO_INSTITUTION = 'Other institution'

export function institutionOf(asset: Asset): string {
  if (!isAccountAsset(asset)) return HELD_DIRECTLY
  return institutionName(asset) || NO_INSTITUTION
}

export function taxTreatmentOf(asset: Asset): TaxTreatment {
  if (!isAccountAsset(asset)) return TaxTreatment.Taxable
  switch (asset.type) {
    case AccountType.ROTH:
    case AccountType.Roth401K:
      return TaxTreatment.TaxFree
    case AccountType.TRADITIONAL:
    case AccountType.TRADITIONAL401K:
      return TaxTreatment.TaxDeferred
    case AccountType.HSA:
      return TaxTreatment.Hsa
    default:
      return TaxTreatment.Taxable
  }
}

function liquidityOf(asset: Asset): Liquidity | null {
  switch (asset.kind) {
    case AssetKind.Cash:
      return Liquidity.CashNow
    case AssetKind.Crypto:
      return null
    case AssetKind.Vehicle:
      return Liquidity.CashWithinMonth
    case AssetKind.Property:
    case AssetKind.PrivateInvestment:
      return Liquidity.HardToSell
    case AssetKind.PreciousMetals:
      return asset.investable ? Liquidity.CashWithinMonth : Liquidity.HardToSell
    case AssetKind.Investment: {
      const treatment = taxTreatmentOf(asset)
      return treatment === TaxTreatment.TaxFree || treatment === TaxTreatment.TaxDeferred ? Liquidity.Locked : null
    }
    default:
      return Liquidity.HardToSell
  }
}

/** Fractions of one dollar of a slice in each liquidity. */
function liquidityBucket(asset: Asset, composition: Composition): Bucket {
  const whole = liquidityOf(asset)
  if (whole) return { [whole]: 1 }
  const cash = composition.classes[AllocationClass.Cash] ?? 0
  return { [Liquidity.CashNow]: cash, [Liquidity.CashWithinMonth]: 1 - cash }
}

function classOnlyComposition(cls: AllocationClass): Composition {
  const c = emptyComposition()
  c.classes[cls] = 1
  return c
}

/** The class of an Asset that is not an investment account. */
function wholeAssetClass(asset: Asset): AllocationClass {
  switch (asset.kind) {
    case AssetKind.Cash:
      return AllocationClass.Cash
    case AssetKind.Crypto:
      return AllocationClass.Crypto
    case AssetKind.Property:
      return AllocationClass.RealEstate
    case AssetKind.PrivateInvestment:
      return AllocationClass.PrivateCompanies
    case AssetKind.PreciousMetals:
      return asset.investable ? AllocationClass.Commodities : AllocationClass.Other
    default:
      return AllocationClass.Other
  }
}

// ── Slices ────────────────────────────────────────────────────────────────────

interface Slice {
  asset: Asset
  /** The Position symbol; null for the cash of an account or a whole Asset. */
  symbol: string | null
  label: string
  /** Value × Share. */
  value: number
  composition: Composition
}

/** The newest record of each symbol that still has a quantity. */
function openPositions(positions: readonly Position[], accountId: string): Position[] {
  const latest = new Map<string, Position>()
  for (const p of positions) {
    // The later record in the list wins, as in the market store.
    if (p.accountId === accountId) latest.set(p.symbol, p)
  }
  return [...latest.values()].filter((p) => p.quantity > 0)
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function investmentSlices(asset: Account, value: number, input: AllocationInput): Slice[] {
  const ctx = { profiles: input.fundData, overrides: input.fundOverrides }
  const share = asset.sharePct / 100
  const positions = openPositions(input.positions, asset.id)
  const worth = (p: Position): number => (Number.isFinite(p.marketValue) && p.marketValue > 0 ? p.marketValue : 0)
  const positionsTotal = positions.reduce((sum, p) => sum + worth(p), 0)
  const remainder = value - positionsTotal
  // Positions worth more than the account shrink in proportion, so the slices add up to the account value.
  const scale = remainder >= 0 ? 1 : positionsTotal > 0 ? value / positionsTotal : 0

  const slices: Slice[] = positions
    .map((p) => ({
      asset,
      symbol: p.symbol,
      label: p.symbol,
      value: worth(p) * scale * share,
      composition: compose(p.symbol, ctx, p.assetType),
    }))
    .filter((s) => s.value > 0)

  if (remainder > 0.005) {
    const calculated = asset.valuationMode === ValuationMode.Calculated
    slices.push({
      asset,
      symbol: null,
      label: calculated ? 'Cash' : 'No positions',
      value: remainder * share,
      composition: classOnlyComposition(calculated ? AllocationClass.Cash : AllocationClass.Unclassified),
    })
  }
  return slices
}

function cryptoSlices(asset: Account, value: number): Slice[] {
  const share = asset.sharePct / 100
  const cash = Math.min(Math.max(asset.cashBalance, 0), value)
  return [
    { asset, symbol: null, label: asset.displayName, value: (value - cash) * share, composition: classOnlyComposition(AllocationClass.Crypto) },
    { asset, symbol: null, label: 'Cash', value: cash * share, composition: classOnlyComposition(AllocationClass.Cash) },
  ].filter((slice) => slice.value > 0)
}

function slicesOf(line: AssetLine, input: AllocationInput): Slice[] {
  const { asset } = line
  if (isAccountAsset(asset) && asset.kind === AssetKind.Investment) return investmentSlices(asset, line.value, input)
  if (isAccountAsset(asset) && asset.kind === AssetKind.Crypto && asset.valuationMode === ValuationMode.Calculated) return cryptoSlices(asset, line.value)
  return [{ asset, symbol: null, label: asset.displayName, value: line.counted, composition: classOnlyComposition(wholeAssetClass(asset)) }]
}

function equityShare(line: AssetLine): number {
  if (line.equity === null) return 1
  return line.counted > 0 ? Math.max(0, line.equity) / line.counted : 0
}

// ── Rows ──────────────────────────────────────────────────────────────────────

/** Row key → source label → value. */
type Sources = Map<string, Map<string, number>>

function addSource(sources: Sources, key: string, label: string, amount: number): void {
  if (amount === 0) return
  const row = sources.get(key) ?? new Map<string, number>()
  row.set(label, (row.get(label) ?? 0) + amount)
  sources.set(key, row)
}

/** Rows that say "we do not know" go last, whatever their size. */
const LAST_KEYS: readonly string[] = [UNKNOWN, AllocationClass.Other, AllocationClass.Unclassified]

/** Largest first; Unknown, Other and Unclassified last; ties in the order of the table. */
function rowsFrom(bucket: Bucket, order: readonly string[], labels: Record<string, string>, total: number, sources: Sources): BreakdownRow[] {
  const keys = [...order, ...Object.keys(bucket).filter((k) => !order.includes(k))]
  const rows: BreakdownRow[] = []
  for (const key of keys) {
    const value = round2(bucket[key] ?? 0)
    if (Math.abs(value) < 0.005) continue
    const rowSources = [...(sources.get(key) ?? new Map<string, number>()).entries()]
      .map(([label, amount]) => ({ label, value: round2(amount) }))
      .filter((s) => Math.abs(s.value) >= 0.005)
      .sort((a, b) => b.value - a.value)
    rows.push({ key, label: key === UNKNOWN ? 'Unknown' : (labels[key] ?? key), value, pct: total > 0 ? (value / total) * 100 : 0, sources: rowSources })
  }
  const rank = (key: string): number => (LAST_KEYS.includes(key) ? 1 : 0)
  // Array.prototype.sort is stable, so equal rows keep the table order.
  return rows.sort((a, b) => rank(a.key) - rank(b.key) || b.value - a.value)
}

function sliceSourceLabel(slice: Slice): string {
  if (slice.symbol !== null) return `${slice.symbol} · ${slice.asset.displayName}`
  return slice.label === slice.asset.displayName ? slice.label : `${slice.label} · ${slice.asset.displayName}`
}

function topClassOf(composition: Composition): AllocationClass {
  let best: AllocationClass = AllocationClass.Unclassified
  let bestValue = -1
  for (const cls of CLASS_ORDER) {
    const n = composition.classes[cls] ?? 0
    if (n > bestValue) {
      best = cls
      bestValue = n
    }
  }
  return best
}

/** Is a profile older than the limit? */
export function isFundDataStale(profile: Pick<FundProfile, 'fetchedAt'>, today: string = todayISO()): boolean {
  const fetched = profile.fetchedAt.slice(0, 10)
  return !/^\d{4}-\d{2}-\d{2}$/.test(fetched) || daysBetween(fetched, today) > FUND_DATA_MAX_AGE_DAYS
}

// ── The breakdowns ────────────────────────────────────────────────────────────

export function buildBreakdowns(input: AllocationInput, options: AllocationOptions = {}): Breakdowns {
  const today = options.today ?? todayISO()
  const snapshot = buildNetWorth(input, options.valuesOn ?? today, today)
  const profileOf = (symbol: string): FundProfile | undefined => {
    const ov = input.fundOverrides[normalizeSymbol(symbol)]
    return input.fundData[normalizeSymbol(ov?.proxy ?? symbol)]
  }

  const total: Composition = emptyComposition()
  const tax: Bucket = {}
  const liquidity: Bucket = {}
  const owner: Bucket = {}
  const held = new Map<string, { value: number; accounts: Map<string, number> }>()
  const funds = new Map<string, { value: number; unclassified: number; composition: Composition }>()
  const sources = {
    classes: new Map() as Sources,
    region: new Map() as Sources,
    size: new Map() as Sources,
    sector: new Map() as Sources,
    tax: new Map() as Sources,
    liquidity: new Map() as Sources,
    owner: new Map() as Sources,
  }
  let sum = 0

  for (const line of snapshot.assets) {
    const asset = line.asset
    if (line.isClosed || line.belowTotal || line.value <= 0 || asset.sharePct <= 0) continue
    if (options.investableOnly && !asset.investable) continue

    const kept = options.subtractLinkedDebts ? equityShare(line) : 1
    if (kept <= 0) continue

    for (const slice of slicesOf(line, input).map((whole) => ({ ...whole, value: whole.value * kept }))) {
      sum += slice.value
      const source = sliceSourceLabel(slice)
      addScaled(total, slice.composition, slice.value)
      for (const field of ['classes', 'region', 'size', 'sector'] as const) {
        for (const [key, fraction] of Object.entries(slice.composition[field])) addSource(sources[field], key, source, fraction * slice.value)
      }
      const treatment = taxTreatmentOf(asset)
      bump(tax, treatment, slice.value)
      addSource(sources.tax, treatment, source, slice.value)
      for (const [key, fraction] of Object.entries(liquidityBucket(asset, slice.composition))) {
        bump(liquidity, key, fraction * slice.value)
        addSource(sources.liquidity, key, source, fraction * slice.value)
      }
      owner[line.ownerName] = (owner[line.ownerName] ?? 0) + slice.value
      addSource(sources.owner, line.ownerName, source, slice.value)

      const institution = institutionOf(asset)
      const group = held.get(institution) ?? { value: 0, accounts: new Map<string, number>() }
      group.value += slice.value
      group.accounts.set(asset.displayName, (group.accounts.get(asset.displayName) ?? 0) + slice.value)
      held.set(institution, group)

      if (slice.symbol !== null) {
        const key = normalizeSymbol(slice.symbol)
        const entry = funds.get(key) ?? { value: 0, unclassified: 0, composition: slice.composition }
        entry.value += slice.value
        entry.unclassified += (slice.composition.classes[AllocationClass.Unclassified] ?? 0) * slice.value
        funds.set(key, entry)
      }
    }
  }

  const stockTotal = round2(Object.values(total.region).reduce((a, b) => a + b, 0))
  const totalValue = round2(sum)

  const ownerOrder = snapshot.assets.map((l) => l.ownerName).filter((n, i, all) => all.indexOf(n) === i)

  const heldGroups: HeldGroup[] = [...held.entries()]
    .map(([institution, group]) => ({
      institution,
      value: round2(group.value),
      pct: totalValue > 0 ? (group.value / totalValue) * 100 : 0,
      accounts: [...group.accounts.entries()]
        .map(([name, value]) => ({ key: name, label: name, value: round2(value), pct: totalValue > 0 ? (value / totalValue) * 100 : 0 }))
        .sort((a, b) => b.value - a.value),
    }))
    .sort((a, b) => b.value - a.value)

  const fundRows: FundRow[] = [...funds.entries()]
    .map(([symbol, entry]) => {
      const profile = profileOf(symbol)
      const ov = input.fundOverrides[symbol]
      const hasOverride = ov !== undefined && Object.keys(ov).length > 0
      // A holding the user put in one class does not use Yahoo's data, so its age does not count.
      const used = ov?.assetClass ? undefined : profile
      let status: FundStatus
      if (used) status = isFundDataStale(used, today) ? 'stale' : 'data'
      else status = hasOverride ? 'override' : 'missing'
      return {
        symbol,
        name: profile?.name ?? null,
        category: profile?.category ?? null,
        value: round2(entry.value),
        unclassifiedValue: round2(entry.unclassified),
        status,
        fetchedAt: used?.fetchedAt ?? null,
        topClass: topClassOf(entry.composition),
        hasOverride,
      }
    })
    .sort((a, b) => b.value - a.value)

  const dates = fundRows.map((f) => f.fetchedAt).filter((d): d is string => d !== null)
  const oldest = dates.length > 0 ? dates.reduce((min, d) => (d < min ? d : min)) : null

  return {
    total: totalValue,
    assetClass: rowsFrom(total.classes, CLASS_ORDER, CLASS_LABELS, totalValue, sources.classes),
    stockTotal,
    region: rowsFrom(total.region, REGION_ORDER, REGION_LABELS, stockTotal, sources.region),
    size: rowsFrom(total.size, SIZE_ORDER, SIZE_LABELS, stockTotal, sources.size),
    sector: rowsFrom(total.sector, SECTOR_ORDER, SECTOR_LABELS, stockTotal, sources.sector),
    tax: rowsFrom(tax, TAX_ORDER, TAX_LABELS, totalValue, sources.tax),
    liquidity: rowsFrom(liquidity, LIQUIDITY_ORDER, LIQUIDITY_LABELS, totalValue, sources.liquidity),
    owner: rowsFrom(owner, ownerOrder, {}, totalValue, sources.owner),
    held: heldGroups,
    funds: fundRows,
    unclassifiedValue: round2(total.classes[AllocationClass.Unclassified] ?? 0),
    oldestFundData: oldest,
  }
}

// ── What to fetch ─────────────────────────────────────────────────────────────

/** Symbols that can have Yahoo data: not a name with spaces, not too long, and not the id of a fund with no public ticker. */
export function looksLikeTicker(symbol: string): boolean {
  const ticker = normalizeSymbol(symbol)
  return /^[A-Z0-9.^=-]{1,15}$/.test(ticker) && !hasNoPublicTicker(ticker)
}

/**
 * Every symbol the app should have Yahoo data for: the holdings (see `holdingSymbols`), and the funds that
 * the saved profiles of funds of funds name, down 3 levels. Symbols without a profile yet are leaves for now.
 */
export function wantedSymbols(input: Pick<AllocationInput, 'assets' | 'positions' | 'fundOverrides' | 'fundData'>): string[] {
  const wanted = new Set(holdingSymbols(input))
  let frontier = [...wanted]
  for (let depth = 0; depth < 3; depth++) {
    const next: string[] = []
    for (const symbol of frontier) {
      const profile = input.fundData[symbol]
      if (!profile) continue
      for (const held of lookThroughSymbols(profile, input.fundOverrides[symbol])) {
        if (!wanted.has(held) && looksLikeTicker(held)) {
          wanted.add(held)
          next.push(held)
        }
      }
    }
    frontier = next
  }
  return [...wanted]
}

/**
 * The symbols of the open Positions in counted investment accounts whose fund data the app should read:
 * no Yahoo ticker and cash equivalents are left out.
 */
export function holdingSymbols(input: Pick<AllocationInput, 'assets' | 'positions' | 'fundOverrides'>): string[] {
  const symbols = new Set<string>()
  for (const asset of input.assets) {
    if (asset.kind !== AssetKind.Investment || asset.closedOn !== null || asset.sharePct <= 0) continue
    for (const p of openPositions(input.positions, asset.id)) {
      if (p.assetType === AssetType.CashEquivalent || p.assetType === AssetType.Cash || p.assetType === AssetType.Crypto) continue
      const key = normalizeSymbol(p.symbol)
      const ov = input.fundOverrides[key]
      if (ov?.assetClass) continue
      const target = normalizeSymbol(ov?.proxy ?? key)
      if (looksLikeTicker(target)) symbols.add(target)
    }
  }
  return [...symbols]
}
