// ─────────────────────────────────────────────────────────────────────────────
// utils/fundTables.ts
//
// Built-in tables for the look-inside-funds data. Yahoo gives a category name for
// a fund but no region or company size, so the category name maps to both here.
// The numbers are rough: the user can change the region and size of any fund.
// ─────────────────────────────────────────────────────────────────────────────

import { AllocationClass, CompanySize, Liquidity, Region, Sector, TaxTreatment } from '@/types/enums'

export type Weights<K extends string> = Partial<Record<K, number>>

export interface CategoryRule {
  /** Share of the stock part in each region. Adds up to 1. */
  region?: Weights<Region>
  /** Share of the stock part in each company size. Adds up to 1. */
  size?: Weights<CompanySize>
  /** The whole fund counts in this class and its mix is ignored (real estate, commodities). */
  wholeClass?: AllocationClass
}

const US_LARGE: CategoryRule = { region: { [Region.Us]: 1 }, size: { [CompanySize.Large]: 1 } }
const US_MID: CategoryRule = { region: { [Region.Us]: 1 }, size: { [CompanySize.Mid]: 1 } }
const US_SMALL: CategoryRule = { region: { [Region.Us]: 1 }, size: { [CompanySize.Small]: 1 } }
const DEVELOPED_LARGE: CategoryRule = { region: { [Region.Developed]: 1 }, size: { [CompanySize.Large]: 1 } }
const DEVELOPED_SMALL_MID: CategoryRule = { region: { [Region.Developed]: 1 }, size: { [CompanySize.Mid]: 0.5, [CompanySize.Small]: 0.5 } }
const EMERGING_LARGE: CategoryRule = { region: { [Region.Emerging]: 1 }, size: { [CompanySize.Large]: 1 } }
const GLOBAL_LARGE: CategoryRule = {
  region: { [Region.Us]: 0.6, [Region.Developed]: 0.35, [Region.Emerging]: 0.05 },
  size: { [CompanySize.Large]: 1 },
}
const GLOBAL_SMALL_MID: CategoryRule = {
  region: { [Region.Us]: 0.6, [Region.Developed]: 0.35, [Region.Emerging]: 0.05 },
  size: { [CompanySize.Mid]: 0.5, [CompanySize.Small]: 0.5 },
}
/** Target-date and allocation funds that cannot be looked through. */
const BLENDED: CategoryRule = {
  region: { [Region.Us]: 0.65, [Region.Developed]: 0.28, [Region.Emerging]: 0.07 },
  size: { [CompanySize.Large]: 0.8, [CompanySize.Mid]: 0.15, [CompanySize.Small]: 0.05 },
}

const SECTOR_CATEGORY = new RegExp(
  [
    '^(technology|health|financial|utilities|communications|consumer (cyclical|defensive)|industrials)',
    '^(equity energy|natural resources|infrastructure|equity precious metals|miscellaneous sector)',
  ].join('|'),
  'i',
)
const BOND_CATEGORY = /bond|muni|treasury|government|inflation-protected|high yield|multisector|money market|credit|convertibles|preferred|bank loan/i

/** Checked in order; the first match wins. Matching ignores case. */
const CATEGORY_RULES: readonly (readonly [RegExp, CategoryRule])[] = [
  [/^real estate$|^global real estate$|^property/i, { wholeClass: AllocationClass.RealEstate }],
  [/^commodit/i, { wholeClass: AllocationClass.Commodities }],
  [/^large (blend|value|growth)$/i, US_LARGE],
  [/^mid-cap (blend|value|growth)$/i, US_MID],
  [/^small (blend|value|growth)$/i, US_SMALL],
  [/^foreign large (blend|value|growth)$/i, DEVELOPED_LARGE],
  [/^foreign small\/mid (blend|value|growth)$/i, DEVELOPED_SMALL_MID],
  [/^diversified emerging mkts$|^china region$|^india equity$|^latin america stock$|^emerging/i, EMERGING_LARGE],
  [/^europe stock$|^japan stock$|^pacific\/asia ex-japan stk$|^miscellaneous region$/i, DEVELOPED_LARGE],
  [/^(global|world) .*(large-stock|large stock) (blend|value|growth)$/i, GLOBAL_LARGE],
  [/^(global|world) .*small\/mid/i, GLOBAL_SMALL_MID],
  [/^target-date|^target-risk|allocation/i, BLENDED],
  // Sector and theme funds are mostly US large companies.
  [SECTOR_CATEGORY, US_LARGE],
  // Bond funds hold little or no stock. The rare stock part (convertibles) counts as US.
  [BOND_CATEGORY, US_LARGE],
]

export function categoryRule(category: string | null | undefined): CategoryRule | null {
  const name = category?.trim()
  if (!name) return null
  for (const [pattern, rule] of CATEGORY_RULES) {
    if (pattern.test(name)) return rule
  }
  return null
}

/** Categories of funds that hold other funds. */
export function isAllocationCategory(category: string | null | undefined): boolean {
  return /^target-date|^target-risk|allocation/i.test(category?.trim() ?? '')
}

/** A mutual fund ticker has four letters and an X (VTSMX). */
export const MUTUAL_FUND_TICKER = /^[A-Z]{4}X$/

// ── Countries ─────────────────────────────────────────────────────────────────

const EMERGING_COUNTRIES: ReadonlySet<string> = new Set([
  'china',
  'india',
  'brazil',
  'taiwan',
  'south korea',
  'korea',
  'mexico',
  'south africa',
  'saudi arabia',
  'indonesia',
  'thailand',
  'malaysia',
  'philippines',
  'poland',
  'turkey',
  'chile',
  'colombia',
  'peru',
  'greece',
  'hungary',
  'czech republic',
  'czechia',
  'egypt',
  'kuwait',
  'qatar',
  'united arab emirates',
  'argentina',
  'vietnam',
  'pakistan',
])

/** The region of a company by its country (Yahoo's English name). Null when the country is not known. */
export function regionForCountry(country: string | null | undefined): Region | null {
  const name = country?.trim().toLowerCase()
  if (!name) return null
  if (name === 'united states' || name === 'usa' || name === 'us') return Region.Us
  return EMERGING_COUNTRIES.has(name) ? Region.Emerging : Region.Developed
}

// ── Company size ──────────────────────────────────────────────────────────────

export const LARGE_CAP_MIN = 10_000_000_000
export const MID_CAP_MIN = 2_000_000_000

export function sizeForMarketCap(marketCap: number | null | undefined): CompanySize | null {
  if (typeof marketCap !== 'number' || !Number.isFinite(marketCap) || marketCap <= 0) return null
  if (marketCap >= LARGE_CAP_MIN) return CompanySize.Large
  return marketCap >= MID_CAP_MIN ? CompanySize.Mid : CompanySize.Small
}

// ── Labels and order ──────────────────────────────────────────────────────────

export const CLASS_ORDER: readonly AllocationClass[] = [
  AllocationClass.UsStocks,
  AllocationClass.IntlStocks,
  AllocationClass.Bonds,
  AllocationClass.Cash,
  AllocationClass.RealEstate,
  AllocationClass.Crypto,
  AllocationClass.PrivateCompanies,
  AllocationClass.Commodities,
  AllocationClass.Other,
  AllocationClass.Unclassified,
]

export const CLASS_LABELS: Record<AllocationClass, string> = {
  [AllocationClass.UsStocks]: 'US stocks',
  [AllocationClass.IntlStocks]: 'International stocks',
  [AllocationClass.Bonds]: 'Bonds',
  [AllocationClass.Cash]: 'Cash',
  [AllocationClass.RealEstate]: 'Real estate',
  [AllocationClass.Crypto]: 'Crypto',
  [AllocationClass.PrivateCompanies]: 'Private companies',
  [AllocationClass.Commodities]: 'Commodities',
  [AllocationClass.Other]: 'Other',
  [AllocationClass.Unclassified]: 'Not classified',
}

export const REGION_ORDER: readonly Region[] = [Region.Us, Region.Developed, Region.Emerging]
export const REGION_LABELS: Record<Region, string> = {
  [Region.Us]: 'US',
  [Region.Developed]: 'Developed markets',
  [Region.Emerging]: 'Emerging markets',
}

export const SIZE_ORDER: readonly CompanySize[] = [CompanySize.Large, CompanySize.Mid, CompanySize.Small]
export const SIZE_LABELS: Record<CompanySize, string> = {
  [CompanySize.Large]: 'Large',
  [CompanySize.Mid]: 'Mid',
  [CompanySize.Small]: 'Small',
}

export const SECTOR_ORDER: readonly Sector[] = [
  Sector.Technology,
  Sector.FinancialServices,
  Sector.Healthcare,
  Sector.ConsumerCyclical,
  Sector.Industrials,
  Sector.CommunicationServices,
  Sector.ConsumerDefensive,
  Sector.Energy,
  Sector.Utilities,
  Sector.RealEstate,
  Sector.BasicMaterials,
]
export const SECTOR_LABELS: Record<Sector, string> = {
  [Sector.Technology]: 'Technology',
  [Sector.Healthcare]: 'Healthcare',
  [Sector.FinancialServices]: 'Financial services',
  [Sector.ConsumerCyclical]: 'Consumer cyclical',
  [Sector.ConsumerDefensive]: 'Consumer defensive',
  [Sector.Industrials]: 'Industrials',
  [Sector.Energy]: 'Energy',
  [Sector.Utilities]: 'Utilities',
  [Sector.RealEstate]: 'Real estate',
  [Sector.BasicMaterials]: 'Basic materials',
  [Sector.CommunicationServices]: 'Communication services',
}

export const TAX_ORDER: readonly TaxTreatment[] = [TaxTreatment.Taxable, TaxTreatment.TaxDeferred, TaxTreatment.TaxFree, TaxTreatment.Hsa]
export const TAX_LABELS: Record<TaxTreatment, string> = {
  [TaxTreatment.Taxable]: 'Taxable',
  [TaxTreatment.TaxDeferred]: 'Tax-deferred',
  [TaxTreatment.TaxFree]: 'Tax-free (Roth)',
  [TaxTreatment.Hsa]: 'HSA',
}

export const LIQUIDITY_ORDER: readonly Liquidity[] = [Liquidity.CashNow, Liquidity.CashWithinMonth, Liquidity.Locked, Liquidity.HardToSell]
export const LIQUIDITY_LABELS: Record<Liquidity, string> = {
  [Liquidity.CashNow]: 'Cash now',
  [Liquidity.CashWithinMonth]: 'Cash within a month',
  [Liquidity.Locked]: 'Locked until age 59½',
  [Liquidity.HardToSell]: 'Hard to sell',
}

/** Classes a user can give a whole holding, in menu order. */
export const OVERRIDE_CLASSES = [
  AllocationClass.Bonds,
  AllocationClass.Cash,
  AllocationClass.RealEstate,
  AllocationClass.Crypto,
  AllocationClass.PrivateCompanies,
  AllocationClass.Commodities,
  AllocationClass.Other,
] as const
