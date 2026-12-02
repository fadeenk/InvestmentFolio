import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../src/index'
import { normalizeSummary, resetFundSession, toSector } from '../src/services/fund.service'
import type { FundResponse } from '../src/types/fund'

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>

/** What Yahoo wraps around a number. */
const raw = (n: number) => ({ raw: n, fmt: String(n) })

// Made-up fund data in the shape of Yahoo's quoteSummary.
const FUND_RESULT = {
	quoteType: { quoteType: 'ETF', longName: 'Sample Index Fund' },
	price: { quoteType: 'ETF' },
	fundProfile: { categoryName: 'Large Blend' },
	topHoldings: {
		stockPosition: raw(0.97),
		bondPosition: raw(0.01),
		cashPosition: raw(0.01),
		otherPosition: raw(0.005),
		preferredPosition: raw(0.003),
		convertiblePosition: raw(0.002),
		holdings: [
			{ symbol: 'aaa', holdingName: 'Sample Inc', holdingPercent: raw(0.07) },
			{ symbol: 'BBB', holdingName: 'Example Corp', holdingPercent: raw(0.05) },
			{ holdingName: 'No symbol', holdingPercent: raw(0.04) },
		],
		sectorWeightings: [{ realestate: raw(0.02) }, { technology: raw(0.4) }, { consumer_cyclical: raw(0.1) }, { not_a_sector: raw(0.3) }, { energy: raw(0) }],
	},
}

const STOCK_RESULT = {
	quoteType: { quoteType: 'EQUITY', shortName: 'Sample Inc.' },
	price: { quoteType: 'EQUITY', marketCap: raw(250_000_000_000) },
	assetProfile: { sector: 'Financial Services', country: 'United States' },
}

interface SummaryReply {
	status?: number
	result?: unknown
}

let sessions = 0

function urlOf(input: RequestInfo | URL): string {
	if (typeof input === 'string') return input
	if (input instanceof URL) return input.toString()
	return input.url
}

/** A fake Yahoo: cookie page, crumb page and quoteSummary. `replies` maps a symbol to its answers, in order (the last one repeats). */
function mockYahoo(replies: Record<string, SummaryReply[]>) {
	const calls: { url: string; headers: Headers }[] = []
	const used: Record<string, number> = {}
	vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
		const url = urlOf(input)
		calls.push({ url, headers: new Headers(init?.headers) })
		if (url.startsWith('https://fc.yahoo.com')) {
			sessions++
			return Promise.resolve(new Response('', { status: 404, headers: { 'set-cookie': `A3=cookie${sessions}; Domain=.yahoo.com; Path=/` } }))
		}
		if (url.startsWith('https://query1.finance.yahoo.com/v1/test/getcrumb')) return Promise.resolve(new Response(`crumb${sessions}`))
		const symbol = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '')
		const list = replies[symbol] ?? [{ status: 404 }]
		const index = Math.min(used[symbol] ?? 0, list.length - 1)
		used[symbol] = (used[symbol] ?? 0) + 1
		const reply = list[index]
		const status = reply.status ?? 200
		const body = status === 200 ? { quoteSummary: { result: [reply.result], error: null } } : { quoteSummary: { result: null, error: { code: 'Not Found' } } }
		return Promise.resolve(new Response(JSON.stringify(body), { status }))
	})
	return calls
}

function get(path: string, method = 'GET'): Promise<Response> {
	return worker.fetch(new IncomingRequest(`http://example.com${path}`, { method, headers: { Origin: 'http://localhost:3000' } }), {
		FRONTEND_ORIGIN: 'http://localhost:3000',
	})
}

async function readFund(res: Response): Promise<FundResponse> {
	const body: unknown = await res.json()
	return body as FundResponse
}

beforeEach(() => {
	sessions = 0
	resetFundSession()
})

afterEach(() => {
	vi.restoreAllMocks()
})

describe('normalizeSummary', () => {
	it('turns a fund result into a profile', () => {
		const profile = normalizeSummary('vtest', FUND_RESULT)!

		expect(profile).toMatchObject({
			symbol: 'VTEST',
			name: 'Sample Index Fund',
			quoteType: 'ETF',
			category: 'Large Blend',
			sector: null,
			country: null,
			marketCap: null,
		})
		// Preferred shares and convertibles count as bonds.
		expect(profile.mix).toEqual({ stock: 0.97, bond: 0.01 + 0.003 + 0.002, cash: 0.01, other: 0.005 })
		expect(profile.holdings).toEqual([
			{ symbol: 'AAA', name: 'Sample Inc', weight: 0.07 },
			{ symbol: 'BBB', name: 'Example Corp', weight: 0.05 },
		])
	})

	it('keeps only the 11 sectors, with Yahoo realestate as real_estate, and drops zero weights', () => {
		const profile = normalizeSummary('VTEST', FUND_RESULT)!

		expect(profile.sectors).toEqual({ real_estate: 0.02, technology: 0.4, consumer_cyclical: 0.1 })
	})

	it('reads sector, country and market value of a single stock', () => {
		expect(normalizeSummary('SAMP', STOCK_RESULT)).toMatchObject({
			quoteType: 'EQUITY',
			name: 'Sample Inc.',
			sector: 'financial_services',
			country: 'United States',
			marketCap: 250_000_000_000,
			mix: null,
			holdings: [],
		})
	})

	it('gives a null mix when Yahoo gives none but the result has a category', () => {
		const profile = normalizeSummary('VTEST', { quoteType: { quoteType: 'MUTUALFUND' }, fundProfile: { categoryName: 'Large Blend' }, topHoldings: {} })

		expect(profile?.mix).toBeNull()
		expect(profile?.category).toBe('Large Blend')
	})

	it('gives null for an empty result and for one with nothing the app can use', () => {
		expect(normalizeSummary('VTEST', {})).toBeNull()
		expect(normalizeSummary('VTEST', null)).toBeNull()
		expect(normalizeSummary('VTEST', { quoteType: { quoteType: 'MUTUALFUND' }, topHoldings: {} })).toBeNull()
	})

	it('keeps a mix part at 0 when Yahoo reports a small negative one', () => {
		const profile = normalizeSummary('VTEST', {
			quoteType: { quoteType: 'ETF' },
			topHoldings: { stockPosition: raw(1.02), bondPosition: raw(0), cashPosition: raw(-0.02), otherPosition: raw(0) },
		})

		expect(profile?.mix).toEqual({ stock: 1.02, bond: 0, cash: 0, other: 0 })
	})

	it('keeps at most 10 holdings', () => {
		const holdings = Array.from({ length: 14 }, (_, i) => ({ symbol: `H${i}`, holdingName: `Holding ${i}`, holdingPercent: raw(0.01) }))

		expect(normalizeSummary('VTEST', { quoteType: { quoteType: 'ETF' }, topHoldings: { holdings } })!.holdings).toHaveLength(10)
	})
})

describe('toSector', () => {
	it('knows Yahoo names and keys', () => {
		expect(toSector('Financial Services')).toBe('financial_services')
		expect(toSector('realestate')).toBe('real_estate')
		expect(toSector('Basic Materials')).toBe('basic_materials')
		expect(toSector('Space Mining')).toBeNull()
		expect(toSector(undefined)).toBeNull()
	})
})

describe('GET /api/market/fund', () => {
	it('opens a Yahoo session, reads quoteSummary with the crumb and answers with profiles', async () => {
		const calls = mockYahoo({ VTEST: [{ result: FUND_RESULT }], SAMP: [{ result: STOCK_RESULT }] })

		const res = await get('/api/market/fund?symbols=vtest,SAMP')
		const body = await readFund(res)

		expect(res.status).toBe(200)
		expect(Object.keys(body.profiles)).toEqual(['VTEST', 'SAMP'])
		expect(body.notFound).toEqual([])
		expect(body.failed).toEqual({})
		expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:3000')

		expect(calls[0].url).toBe('https://fc.yahoo.com')
		expect(calls[1].url).toBe('https://query1.finance.yahoo.com/v1/test/getcrumb')
		expect(calls[1].headers.get('cookie')).toBe('A3=cookie1')
		const summary = new URL(calls[2].url)
		expect(summary.pathname).toBe('/v10/finance/quoteSummary/VTEST')
		expect(summary.searchParams.get('crumb')).toBe('crumb1')
		expect(summary.searchParams.get('modules')).toContain('topHoldings')
		expect(calls[2].headers.get('cookie')).toBe('A3=cookie1')
		// One session serves both symbols.
		expect(calls.filter((c) => c.url.startsWith('https://fc.yahoo.com'))).toHaveLength(1)
	})

	it('names a symbol that Yahoo does not list', async () => {
		mockYahoo({ VTEST: [{ result: FUND_RESULT }] })

		const body = await readFund(await get('/api/market/fund?symbols=VTEST,NOPE'))

		expect(Object.keys(body.profiles)).toEqual(['VTEST'])
		expect(body.notFound).toEqual(['NOPE'])
	})

	it('opens a new session when Yahoo rejects the crumb, and tries again', async () => {
		const calls = mockYahoo({ VTEST: [{ status: 401 }, { result: FUND_RESULT }] })

		const body = await readFund(await get('/api/market/fund?symbols=VTEST'))

		expect(Object.keys(body.profiles)).toEqual(['VTEST'])
		expect(calls.filter((c) => c.url.startsWith('https://fc.yahoo.com'))).toHaveLength(2)
		expect(new URL(calls.at(-1)!.url).searchParams.get('crumb')).toBe('crumb2')
	})

	it('reports a symbol that stays rate limited, and still answers for the others', async () => {
		mockYahoo({ BUSY: [{ status: 429 }], VTEST: [{ result: FUND_RESULT }] })

		const res = await get('/api/market/fund?symbols=BUSY,VTEST')
		const body = await readFund(res)

		expect(res.status).toBe(200)
		expect(Object.keys(body.failed)).toEqual(['BUSY'])
		expect(body.failed.BUSY).toContain('rate limit')
		expect(Object.keys(body.profiles)).toEqual(['VTEST'])
	}, 15_000)

	it('rejects a missing, an invalid and a too long symbol list, and a POST', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch')

		expect((await get('/api/market/fund')).status).toBe(400)
		expect((await get('/api/market/fund?symbols=,')).status).toBe(400)
		expect((await get('/api/market/fund?symbols=BAD%20NAME')).status).toBe(400)
		expect((await get('/api/market/fund?symbols=A,B,C,D,E,F,G,H,I,J,K')).status).toBe(400)
		expect((await get('/api/market/fund?symbols=VTEST', 'POST')).status).toBe(405)
		expect(fetchSpy).not.toHaveBeenCalled()
	})

	it('reports a failure to open the Yahoo session per symbol', async () => {
		vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(new Response('', { status: 500 })))

		const res = await get('/api/market/fund?symbols=VTEST')
		const body = await readFund(res)

		expect(res.status).toBe(200)
		expect(Object.keys(body.failed)).toEqual(['VTEST'])
	})
})
