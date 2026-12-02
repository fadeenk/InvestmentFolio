/** The 11 standard sectors. The values match the frontend `Sector` enum. */
export const SECTORS = [
	'technology',
	'healthcare',
	'financial_services',
	'consumer_cyclical',
	'consumer_defensive',
	'industrials',
	'energy',
	'utilities',
	'real_estate',
	'basic_materials',
	'communication_services',
] as const

export type Sector = (typeof SECTORS)[number]

export type FundQuoteType = 'ETF' | 'MUTUALFUND' | 'EQUITY' | 'OTHER'

export interface FundMix {
	stock: number
	bond: number
	cash: number
	other: number
}

export interface FundHolding {
	symbol: string
	name: string
	/** Fraction of the fund (0 to 1). */
	weight: number
}

/** What the Worker returns for one symbol. Fractions run from 0 to 1. */
export interface FundProfile {
	symbol: string
	name: string | null
	quoteType: FundQuoteType
	/** Yahoo's category name, for example "Large Blend". */
	category: string | null
	/** Share of the fund in stock, bonds, cash and other. Null when Yahoo gives no mix. */
	mix: FundMix | null
	/** Share of the stock part in each sector. Empty when Yahoo gives none. */
	sectors: Partial<Record<Sector, number>>
	/** The top holdings (at most 10). */
	holdings: FundHolding[]
	/** Single stocks only. */
	sector: Sector | null
	country: string | null
	marketCap: number | null
}

export interface FundResponse {
	profiles: Record<string, FundProfile>
	/** Symbols Yahoo does not list. */
	notFound: string[]
	/** Symbols that failed for another reason (rate limit, network). A later call can try again. */
	failed: Record<string, string>
}
