// ─────────────────────────────────────────────────────────────────────────────
// utils/fundComposition.ts
//
// Turns one symbol into a composition: how one dollar of the holding splits
// across asset classes, regions, company sizes and sectors. Funds that hold
// other funds are looked through. See the net-worth spec, section 13.5.
// ─────────────────────────────────────────────────────────────────────────────

import { AllocationClass, AssetType, Region, Sector } from '@/types/enums'
import type { FundOverride, FundProfile } from '@/types/vault'
import { MUTUAL_FUND_TICKER, categoryRule, isAllocationCategory, regionForCountry, sizeForMarketCap } from '@/utils/fundTables'

import type { Weights } from '@/utils/fundTables'

/** Bucket key for a part with no data. */
export const UNKNOWN = 'unknown'

/** Fractions of one dollar, by key. */
export type Bucket = Record<string, number>

export interface Composition {
  /** Adds up to 1. */
  classes: Bucket
  /** Stock in the US and International stock classes only: region, company size and sector. Each adds up to that stock share. */
  region: Bucket
  size: Bucket
  sector: Bucket
}

export interface FundContext {
  profiles: Readonly<Record<string, FundProfile>>
  overrides: Readonly<Record<string, FundOverride>>
}

const MAX_DEPTH = 3
/** Funds of funds hold a few funds. A fund with more holdings than this is not fetched for look-through. */
const MAX_FUND_HOLDINGS = 8
const MIN_COVERED = 0.5

export function normalizeSymbol(symbol: string): string {
  return symbol.trim().toUpperCase()
}

export function emptyComposition(): Composition {
  return { classes: {}, region: {}, size: {}, sector: {} }
}

export function bump(bucket: Bucket, key: string, amount: number): void {
  if (amount === 0) return
  bucket[key] = (bucket[key] ?? 0) + amount
}

/** Add `source × factor` to `target`. */
export function addScaled(target: Composition, source: Composition, factor: number): void {
  for (const field of ['classes', 'region', 'size', 'sector'] as const) {
    for (const [key, amount] of Object.entries(source[field])) bump(target[field], key, amount * factor)
  }
}

function sumOf(bucket: Weights<string>): number {
  return Object.values(bucket).reduce<number>((total, n) => total + (n ?? 0), 0)
}

/** Scale weights to add up to 1. Returns null when they add up to nothing. */
function normalized(weights: Weights<string> | null | undefined): Bucket | null {
  if (!weights) return null
  const total = sumOf(weights)
  if (!(total > 0)) return null
  const result: Bucket = {}
  for (const [key, n] of Object.entries(weights)) {
    if (typeof n === 'number' && n > 0) result[key] = n / total
  }
  return result
}

function classOnly(cls: AllocationClass): Composition {
  const c = emptyComposition()
  c.classes[cls] = 1
  return c
}

/** The class from the Position's asset type, for a holding that has no data. */
function fallbackComposition(type: AssetType | null): Composition {
  switch (type) {
    case AssetType.Bond:
      return classOnly(AllocationClass.Bonds)
    case AssetType.Cash:
    case AssetType.CashEquivalent:
      return classOnly(AllocationClass.Cash)
    case AssetType.Crypto:
      return classOnly(AllocationClass.Crypto)
    default:
      return classOnly(AllocationClass.Unclassified)
  }
}

/**
 * Put `share` of one dollar in stock. Stock with a known region goes to US stocks (US) or International
 * stocks (developed, emerging), and its size and sector are recorded. Stock with no region is not classified.
 */
function addStock(c: Composition, share: number, regions: Weights<string> | null, sizes: Weights<string> | null, sectors: Weights<string> | null): void {
  if (!(share > 0)) return
  const regionWeights = normalized(regions) ?? { [UNKNOWN]: 1 }
  let known = 0
  for (const [region, weight] of Object.entries(regionWeights)) {
    const amount = share * weight
    if (region === UNKNOWN) {
      bump(c.classes, AllocationClass.Unclassified, amount)
      continue
    }
    bump(c.classes, region === Region.Us ? AllocationClass.UsStocks : AllocationClass.IntlStocks, amount)
    bump(c.region, region, amount)
    known += amount
  }
  for (const [size, weight] of Object.entries(normalized(sizes) ?? { [UNKNOWN]: 1 })) bump(c.size, size, known * weight)
  for (const [sector, weight] of Object.entries(normalized(sectors) ?? { [UNKNOWN]: 1 })) bump(c.sector, sector, known * weight)
}

interface Mix {
  stock: number
  bond: number
  cash: number
  other: number
}

function normalizedMix(mix: Mix | null | undefined): Mix | null {
  if (!mix) return null
  const parts = [mix.stock, mix.bond, mix.cash, mix.other].map((n) => (Number.isFinite(n) && n > 0 ? n : 0))
  const total = parts.reduce((a, b) => a + b, 0)
  if (!(total > 0)) return null
  const [stock, bond, cash, other] = parts.map((n) => n / total) as [number, number, number, number]
  return { stock, bond, cash, other }
}

function single<K extends string>(key: K | undefined): Weights<K> | null {
  return key ? ({ [key]: 1 } as Weights<K>) : null
}

/** A single stock (`EQUITY`). */
function stockComposition(profile: FundProfile, ov: FundOverride | undefined): Composition {
  if (profile.sector === Sector.RealEstate) return classOnly(AllocationClass.RealEstate)
  const c = emptyComposition()
  const region = ov?.region ?? regionForCountry(profile.country) ?? undefined
  const size = ov?.size ?? sizeForMarketCap(profile.marketCap) ?? undefined
  addStock(c, 1, single(region), single(size), single(profile.sector ?? undefined))
  return c
}

/** The fund as one holding, before look-through. `profile` is null when only the user's data exists. */
function ownComposition(profile: FundProfile | null, ov: FundOverride | undefined, fallback: AssetType | null): Composition {
  const rule = categoryRule(profile?.category)
  const userMix = ov?.mix ? normalizedMix({ ...ov.mix, other: 0 }) : null
  if (!userMix && rule?.wholeClass) return classOnly(rule.wholeClass)

  const mix = userMix ?? normalizedMix(profile?.mix)
  if (!mix) return fallbackComposition(fallback)

  const c = emptyComposition()
  bump(c.classes, AllocationClass.Bonds, mix.bond)
  bump(c.classes, AllocationClass.Cash, mix.cash)
  bump(c.classes, AllocationClass.Other, mix.other)
  // A single stock with a user mix keeps its own country, size and sector for the stock part.
  const stock = profile?.quoteType === 'EQUITY' ? profile : null
  const stockRegion = stock ? single(regionForCountry(stock.country) ?? undefined) : null
  const stockSize = stock ? single(sizeForMarketCap(stock.marketCap) ?? undefined) : null
  const stockSector = stock ? single(stock.sector ?? undefined) : null
  addStock(
    c,
    mix.stock,
    single(ov?.region) ?? stockRegion ?? rule?.region ?? null,
    single(ov?.size) ?? stockSize ?? rule?.size ?? null,
    stockSector ?? profile?.sectors ?? null,
  )
  return c
}

/** True when the fund holds other funds: a target-date or allocation category, or a few mutual fund tickers that fill the fund. */
export function isFundOfFunds(profile: FundProfile): boolean {
  if (profile.quoteType === 'EQUITY') return false
  if (isAllocationCategory(profile.category)) return true
  const total = profile.holdings.reduce((sum, h) => sum + h.weight, 0)
  return profile.holdings.length > 0 && total >= 0.9 && profile.holdings.every((h) => MUTUAL_FUND_TICKER.test(h.symbol))
}

function lookThroughOn(profile: FundProfile, ov: FundOverride | undefined): boolean {
  if (ov?.assetClass || ov?.mix) return false
  return ov?.lookThrough ?? isFundOfFunds(profile)
}

/** The holdings of a fund of funds whose own data the app must read for look-through. */
export function lookThroughSymbols(profile: FundProfile, ov?: FundOverride): string[] {
  if (!lookThroughOn(profile, ov) || profile.holdings.length > MAX_FUND_HOLDINGS) return []
  return profile.holdings.map((h) => normalizeSymbol(h.symbol))
}

/**
 * How one dollar of `symbol` splits. `fallback` is the Position's asset type, used when there is no data.
 * The user's overrides come first, then Yahoo's data, then the asset type.
 */
export function compose(symbol: string, ctx: FundContext, fallback: AssetType | null, depth = 0, seen: ReadonlySet<string> = new Set()): Composition {
  const key = normalizeSymbol(symbol)
  const ov = ctx.overrides[key]
  if (ov?.assetClass) return classOnly(ov.assetClass)

  const dataKey = ov?.proxy ? normalizeSymbol(ov.proxy) : key
  const profile = ctx.profiles[dataKey] ?? null
  if (profile?.quoteType === 'EQUITY' && !ov?.mix) return stockComposition(profile, ov)

  const own = ownComposition(profile, ov, fallback)
  if (!profile || depth >= MAX_DEPTH || !lookThroughOn(profile, ov)) return own

  const visited = new Set(seen).add(key).add(dataKey)
  const parts = profile.holdings.filter((h) => {
    const held = ctx.profiles[normalizeSymbol(h.symbol)]
    return held !== undefined && held.quoteType !== 'EQUITY' && !visited.has(normalizeSymbol(h.symbol))
  })
  const covered = parts.reduce((sum, h) => sum + h.weight, 0)
  if (covered < MIN_COVERED) return own

  const factor = covered > 1 ? 1 / covered : 1
  const result = emptyComposition()
  for (const h of parts) addScaled(result, compose(h.symbol, ctx, null, depth + 1, visited), h.weight * factor)
  addScaled(result, own, Math.max(0, 1 - covered * factor))
  return result
}
