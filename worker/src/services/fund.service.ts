import { MarketApiError } from '../types/market'
import { SECTORS } from '../types/fund'
import type { FundHolding, FundMix, FundProfile, FundQuoteType, FundResponse, Sector } from '../types/fund'

// Yahoo's quoteSummary needs a cookie and a crumb. The Worker keeps both in memory only, for the life of the isolate.
const COOKIE_URL = 'https://fc.yahoo.com'
const CRUMB_URL = 'https://query1.finance.yahoo.com/v1/test/getcrumb'
const SUMMARY_URL = 'https://query2.finance.yahoo.com/v10/finance/quoteSummary'
const MODULES = 'quoteType,price,assetProfile,fundProfile,topHoldings'
const BROWSER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
const SESSION_MAX_AGE_MS = 30 * 60 * 1000
const REQUEST_STAGGER_MS = 250
export const MAX_SYMBOLS = 10

interface YahooSession {
	cookie: string
	crumb: string
	createdAt: number
}

let session: YahooSession | null = null

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms))
}

function asRecord(value: unknown): Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** Yahoo wraps numbers as `{ raw, fmt }`. */
function num(value: unknown): number | null {
	if (typeof value === 'number' && Number.isFinite(value)) return value
	const raw = asRecord(value).raw
	return typeof raw === 'number' && Number.isFinite(raw) ? raw : null
}

function str(value: unknown): string | null {
	return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

const SECTOR_KEY_ALIASES: Record<string, Sector> = { realestate: 'real_estate' }

/** Yahoo spells sector keys `realestate` and names like "Financial Services". Returns null for a name that is not one of the 11. */
export function toSector(value: unknown): Sector | null {
	const text = str(value)
	if (!text) return null
	const key = text.toLowerCase().replace(/[\s-]+/g, '_')
	const alias = SECTOR_KEY_ALIASES[key]
	if (alias) return alias
	return (SECTORS as readonly string[]).includes(key) ? (key as Sector) : null
}

function toQuoteType(value: unknown): FundQuoteType {
	const text = str(value)?.toUpperCase()
	if (text === 'ETF' || text === 'MUTUALFUND' || text === 'EQUITY') return text
	return 'OTHER'
}

function toMix(topHoldings: Record<string, unknown>): FundMix | null {
	// Yahoo can report a small negative part (cash owed). The app keeps fractions of 0 or more.
	const part = (value: unknown): number | null => {
		const n = num(value)
		return n === null ? null : Math.max(0, n)
	}
	const stock = part(topHoldings.stockPosition)
	const bond = part(topHoldings.bondPosition)
	const cash = part(topHoldings.cashPosition)
	const other = part(topHoldings.otherPosition)
	const preferred = part(topHoldings.preferredPosition)
	const convertible = part(topHoldings.convertiblePosition)
	if ([stock, bond, cash, other, preferred, convertible].every((v) => v === null)) return null
	// Preferred shares and convertibles behave like bonds.
	return { stock: stock ?? 0, bond: (bond ?? 0) + (preferred ?? 0) + (convertible ?? 0), cash: cash ?? 0, other: other ?? 0 }
}

function toSectors(value: unknown): Partial<Record<Sector, number>> {
	const result: Partial<Record<Sector, number>> = {}
	if (!Array.isArray(value)) return result
	for (const entry of value) {
		for (const [key, raw] of Object.entries(asRecord(entry))) {
			const sector = toSector(key)
			const weight = num(raw)
			if (sector && weight !== null && weight > 0) result[sector] = (result[sector] ?? 0) + weight
		}
	}
	return result
}

function toHoldings(value: unknown): FundHolding[] {
	if (!Array.isArray(value)) return []
	const holdings: FundHolding[] = []
	for (const entry of value) {
		const row = asRecord(entry)
		const weight = num(row.holdingPercent)
		const symbol = str(row.symbol)
		if (!symbol || weight === null || weight <= 0) continue
		holdings.push({ symbol: symbol.toUpperCase(), name: str(row.holdingName) ?? symbol, weight })
	}
	return holdings.slice(0, 10)
}

/** Turn one `quoteSummary.result[0]` into a FundProfile. Returns null when the result has no usable data. */
export function normalizeSummary(symbol: string, result: unknown): FundProfile | null {
	const data = asRecord(result)
	const quoteType = asRecord(data.quoteType)
	const price = asRecord(data.price)
	const assetProfile = asRecord(data.assetProfile)
	const fundProfile = asRecord(data.fundProfile)
	const topHoldings = asRecord(data.topHoldings)

	const type = toQuoteType(quoteType.quoteType ?? price.quoteType)
	if (Object.keys(data).length === 0) return null

	const profile: FundProfile = {
		symbol: symbol.toUpperCase(),
		name: str(quoteType.longName) ?? str(quoteType.shortName) ?? str(price.longName) ?? str(price.shortName),
		quoteType: type,
		category: str(fundProfile.categoryName) ?? str(topHoldings.categoryName),
		mix: toMix(topHoldings),
		sectors: toSectors(topHoldings.sectorWeightings),
		holdings: toHoldings(topHoldings.holdings),
		sector: type === 'EQUITY' ? toSector(assetProfile.sector) : null,
		country: type === 'EQUITY' ? str(assetProfile.country) : null,
		marketCap: type === 'EQUITY' ? num(price.marketCap) : null,
	}
	// A result that says nothing the app can use (no category, mix, sectors, holdings, or stock facts) is not data.
	const hasContent =
		profile.category !== null ||
		profile.mix !== null ||
		Object.keys(profile.sectors).length > 0 ||
		profile.holdings.length > 0 ||
		profile.sector !== null ||
		profile.country !== null ||
		profile.marketCap !== null
	return hasContent ? profile : null
}

function cookieFrom(response: Response): string {
	const headers = response.headers as Headers & { getSetCookie?: () => string[] }
	const list = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [headers.get('set-cookie') ?? '']
	return list
		.map((c) => c.split(';')[0]?.trim() ?? '')
		.filter(Boolean)
		.join('; ')
}

async function openSession(): Promise<YahooSession> {
	const first = await fetch(COOKIE_URL, { headers: { 'user-agent': BROWSER_AGENT }, redirect: 'manual' })
	const cookie = cookieFrom(first)
	if (!cookie) throw new MarketApiError('Yahoo gave no cookie', 502)
	const second = await fetch(CRUMB_URL, { headers: { 'user-agent': BROWSER_AGENT, cookie } })
	if (!second.ok) throw new MarketApiError(`Yahoo crumb request failed: ${second.status}`, 502)
	const crumb = (await second.text()).trim()
	if (!crumb || crumb.includes('<') || crumb.length > 64) throw new MarketApiError('Yahoo gave no crumb', 502)
	return { cookie, crumb, createdAt: Date.now() }
}

async function getSession(force: boolean): Promise<YahooSession> {
	if (!force && session && Date.now() - session.createdAt < SESSION_MAX_AGE_MS) return session
	session = await openSession()
	return session
}

type SummaryOutcome = { kind: 'ok'; profile: FundProfile } | { kind: 'notFound' }

async function fetchSummary(symbol: string): Promise<SummaryOutcome> {
	for (let attempt = 0; attempt < 3; attempt++) {
		const { cookie, crumb } = await getSession(attempt > 0)
		const url = `${SUMMARY_URL}/${encodeURIComponent(symbol)}?modules=${MODULES}&crumb=${encodeURIComponent(crumb)}`
		const res = await fetch(url, { headers: { 'user-agent': BROWSER_AGENT, accept: 'application/json', cookie } })

		// A rejected crumb or a rate limit: open a new session and try again.
		if (res.status === 401 || res.status === 403 || res.status === 429) {
			if (attempt === 2) {
				const retryAfter = res.headers.get('Retry-After')
				throw new MarketApiError(
					res.status === 429 ? 'Yahoo API rate limit exceeded. Try again later.' : `Yahoo refused the request: ${res.status}`,
					res.status === 429 ? 429 : 502,
					retryAfter && Number.isFinite(parseInt(retryAfter, 10)) ? parseInt(retryAfter, 10) : undefined,
				)
			}
			session = null
			await sleep(500 * (attempt + 1))
			continue
		}
		if (res.status === 404) return { kind: 'notFound' }
		if (!res.ok) throw new MarketApiError(`Yahoo API error for ${symbol}: ${res.status}`, 502)

		const json: unknown = await res.json()
		const body = asRecord(json)
		const summary = asRecord(body.quoteSummary)
		const results: unknown[] = Array.isArray(summary.result) ? (summary.result as unknown[]) : []
		const result = results[0]
		if (!result) return { kind: 'notFound' }
		const profile = normalizeSummary(symbol, result)
		return profile ? { kind: 'ok', profile } : { kind: 'notFound' }
	}
	throw new MarketApiError('Yahoo did not answer', 502)
}

/** Read the fund profile of each symbol. A failure for one symbol does not stop the others. */
export async function fetchFundProfiles(symbols: readonly string[]): Promise<FundResponse> {
	const response: FundResponse = { profiles: {}, notFound: [], failed: {} }
	// One at a time: the first call opens the cookie and crumb, and Yahoo rate-limits bursts.
	for (let i = 0; i < symbols.length; i++) {
		const symbol = symbols[i]
		if (i > 0) await sleep(REQUEST_STAGGER_MS)
		try {
			const outcome = await fetchSummary(symbol)
			if (outcome.kind === 'ok') response.profiles[symbol] = outcome.profile
			else response.notFound.push(symbol)
		} catch (error) {
			response.failed[symbol] = error instanceof Error ? error.message : 'Unexpected error'
		}
	}
	return response
}

/** Forget the saved cookie and crumb (tests use this). */
export function resetFundSession(): void {
	session = null
}
