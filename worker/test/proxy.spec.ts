import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../src/index'

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>

// Made-up values: a three-part token, a key and an address with the right shape.
const JWT = 'aaaa.bbbb.cccc'
const ADDRESS = '0x' + '1'.repeat(40)

function post(path: string, body: unknown, headers: Record<string, string> = {}): Request {
	return new IncomingRequest(`http://example.com${path}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', Origin: 'http://localhost:3000', ...headers },
		body: typeof body === 'string' ? body : JSON.stringify(body),
	})
}

function send(request: Request): Promise<Response> {
	return worker.fetch(request, { FRONTEND_ORIGIN: 'http://localhost:3000' })
}

function urlOf(input: RequestInfo | URL): string {
	if (typeof input === 'string') return input
	if (input instanceof URL) return input.toString()
	return input.url
}

function mockUpstream(body: unknown, status = 200) {
	return vi
		.spyOn(globalThis, 'fetch')
		.mockImplementation(() => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })))
}

afterEach(() => {
	vi.restoreAllMocks()
})

describe('coinbase pass-through', () => {
	it('forwards a signed GET to api.coinbase.com and returns the answer', async () => {
		const upstream = mockUpstream({ data: [{ id: 'acc-1' }] })

		const res = await send(post('/api/proxy/coinbase', { path: '/v2/accounts', query: { limit: '100' } }, { Authorization: `Bearer ${JWT}` }))

		expect(res.status).toBe(200)
		expect(await res.json()).toEqual({ data: [{ id: 'acc-1' }] })
		const [url, init] = upstream.mock.calls[0]
		expect(urlOf(url)).toBe('https://api.coinbase.com/v2/accounts?limit=100')
		expect(init?.method).toBe('GET')
		expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${JWT}`)
	})

	it('allows the transactions of one account with a cursor', async () => {
		const upstream = mockUpstream({ data: [] })

		const res = await send(
			post('/api/proxy/coinbase', { path: '/v2/accounts/abc-123/transactions', query: { starting_after: 'tx-9' } }, { Authorization: `Bearer ${JWT}` }),
		)

		expect(res.status).toBe(200)
		expect(urlOf(upstream.mock.calls[0][0])).toBe('https://api.coinbase.com/v2/accounts/abc-123/transactions?starting_after=tx-9')
	})

	it('allows the brokerage accounts list with its limit and cursor', async () => {
		const answer = { accounts: [], has_next: false, cursor: '' }
		const upstream = mockUpstream(answer)

		const res = await send(
			post(
				'/api/proxy/coinbase',
				{ path: '/api/v3/brokerage/accounts', query: { limit: '250', cursor: 'bWFkZS11cA+/==' } },
				{ Authorization: `Bearer ${JWT}` },
			),
		)

		expect(res.status).toBe(200)
		expect(await res.json()).toEqual(answer)
		const [url, init] = upstream.mock.calls[0]
		expect(urlOf(url)).toBe('https://api.coinbase.com/api/v3/brokerage/accounts?limit=250&cursor=bWFkZS11cA%2B%2F%3D%3D')
		expect(init?.method).toBe('GET')
		expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${JWT}`)
	})

	it.each(['789100', 'v1:2026-06-30T00:00:00.5Z|abc~', 'a&limit=1#? b', 'x'.repeat(1024)])(
		'sends the brokerage cursor %s as one encoded value, because Coinbase documents no format',
		async (cursor) => {
			const upstream = mockUpstream({ accounts: [] })

			const res = await send(
				post('/api/proxy/coinbase', { path: '/api/v3/brokerage/accounts', query: { limit: '250', cursor } }, { Authorization: `Bearer ${JWT}` }),
			)

			expect(res.status).toBe(200)
			const url = new URL(urlOf(upstream.mock.calls[0][0]))
			expect(url.origin + url.pathname).toBe('https://api.coinbase.com/api/v3/brokerage/accounts')
			expect([...url.searchParams]).toEqual([
				['limit', '250'],
				['cursor', cursor],
			])
		},
	)

	it('passes an upstream error status through', async () => {
		mockUpstream({ errors: [{ message: 'Unauthorized' }] }, 401)

		const res = await send(post('/api/proxy/coinbase', { path: '/v2/accounts' }, { Authorization: `Bearer ${JWT}` }))

		expect(res.status).toBe(401)
	})

	it('refuses a request with no token', async () => {
		const upstream = mockUpstream({})

		const res = await send(post('/api/proxy/coinbase', { path: '/v2/accounts' }))

		expect(res.status).toBe(401)
		expect(upstream).not.toHaveBeenCalled()
	})

	it.each([
		'/v2/accounts/abc/buys',
		'/v2/user',
		'/../etc',
		'https://evil.example/v2/accounts',
		'/v2/accounts/a b/transactions',
		'/v3/brokerage/accounts',
		'/api/v3/brokerage/accounts/',
		'/api/v3/brokerage/accounts/abc-123',
		'/api/v3/brokerage/accounts?limit=5',
		'/api/v3/brokerage/accounts/../orders',
		'/api/v3/brokerage/orders',
		'/api/v3/brokerage/orders/historical/batch',
		'/api/v3/brokerage/portfolios',
		'/api/v3/brokerage/key_permissions',
	])('refuses the path %s', async (path) => {
		const upstream = mockUpstream({})

		const res = await send(post('/api/proxy/coinbase', { path }, { Authorization: `Bearer ${JWT}` }))

		expect(res.status).toBe(400)
		expect(upstream).not.toHaveBeenCalled()
	})

	it.each<[string, string, Record<string, string>]>([
		['an unknown key on the v2 list', '/v2/accounts', { limit: '5', order: 'asc' }],
		['the v3 cursor on the v2 list', '/v2/accounts', { cursor: 'abc' }],
		['the v2 cursor on the v3 list', '/api/v3/brokerage/accounts', { starting_after: 'abc' }],
		['an unknown key on the v3 list', '/api/v3/brokerage/accounts', { retail_portfolio_id: 'abc' }],
		['the name of an object method', '/api/v3/brokerage/accounts', { constructor: 'abc' }],
		['a v3 cursor with a line break', '/api/v3/brokerage/accounts', { cursor: 'a\r\nb' }],
		['an empty v3 cursor', '/api/v3/brokerage/accounts', { cursor: '' }],
		['a v3 cursor that is too long', '/api/v3/brokerage/accounts', { cursor: 'x'.repeat(1025) }],
	])('refuses %s', async (_name, path, query) => {
		const upstream = mockUpstream({})

		const res = await send(post('/api/proxy/coinbase', { path, query }, { Authorization: `Bearer ${JWT}` }))

		expect(res.status).toBe(400)
		expect(upstream).not.toHaveBeenCalled()
	})

	it('refuses a body that is not JSON', async () => {
		const res = await send(post('/api/proxy/coinbase', 'not json', { Authorization: `Bearer ${JWT}` }))

		expect(res.status).toBe(400)
	})

	it('refuses GET and answers a preflight that allows the Authorization header', async () => {
		const get = await send(new IncomingRequest('http://example.com/api/proxy/coinbase', { headers: { Origin: 'http://localhost:3000' } }))
		expect(get.status).toBe(405)

		const preflight = await send(
			new IncomingRequest('http://example.com/api/proxy/coinbase', { method: 'OPTIONS', headers: { Origin: 'http://localhost:3000' } }),
		)
		expect(preflight.status).toBe(204)
		expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('Authorization')
		expect(preflight.headers.get('Access-Control-Allow-Methods')).toContain('POST')
	})

	it('adds CORS headers to the answer', async () => {
		mockUpstream({ data: [] })

		const res = await send(post('/api/proxy/coinbase', { path: '/v2/accounts' }, { Authorization: `Bearer ${JWT}` }))

		expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:3000')
	})

	it('answers 502 when Coinbase cannot be reached', async () => {
		vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'))

		const res = await send(post('/api/proxy/coinbase', { path: '/v2/accounts' }, { Authorization: `Bearer ${JWT}` }))

		expect(res.status).toBe(502)
	})
})

describe('etherscan pass-through', () => {
	const body = {
		chainid: '1',
		module: 'account',
		action: 'txlist',
		address: ADDRESS,
		startblock: '0',
		endblock: '99999999',
		page: '1',
		offset: '1000',
		sort: 'asc',
	}

	it('builds the Etherscan v2 URL on the Worker and adds the key there', async () => {
		const upstream = mockUpstream({ status: '1', message: 'OK', result: [] })

		const res = await send(post('/api/proxy/etherscan', body, { 'X-Etherscan-Key': 'madeupkey123' }))

		expect(res.status).toBe(200)
		const url = new URL(urlOf(upstream.mock.calls[0][0]))
		expect(url.origin + url.pathname).toBe('https://api.etherscan.io/v2/api')
		expect(url.searchParams.get('apikey')).toBe('madeupkey123')
		expect(url.searchParams.get('action')).toBe('txlist')
		expect(url.searchParams.get('address')).toBe(ADDRESS)
		expect(url.searchParams.get('chainid')).toBe('1')
	})

	it('refuses a request with no key', async () => {
		const upstream = mockUpstream({})

		const res = await send(post('/api/proxy/etherscan', body))

		expect(res.status).toBe(401)
		expect(upstream).not.toHaveBeenCalled()
	})

	it.each([
		['an action it does not allow', { ...body, action: 'balance' }],
		['another module', { ...body, module: 'contract' }],
		['a bad address', { ...body, address: '0x123' }],
		['a non-numeric page', { ...body, page: 'one' }],
		['no chain id', { ...body, chainid: undefined }],
	])('refuses %s', async (_name, payload) => {
		const upstream = mockUpstream({})

		const res = await send(post('/api/proxy/etherscan', payload, { 'X-Etherscan-Key': 'madeupkey123' }))

		expect(res.status).toBe(400)
		expect(upstream).not.toHaveBeenCalled()
	})

	it('lets the browser send the key header (CORS preflight)', async () => {
		const preflight = await send(
			new IncomingRequest('http://example.com/api/proxy/etherscan', { method: 'OPTIONS', headers: { Origin: 'http://localhost:3000' } }),
		)

		expect(preflight.status).toBe(204)
		expect(preflight.headers.get('Access-Control-Allow-Headers')?.toLowerCase()).toContain('x-etherscan-key')
	})
})

describe('unknown routes', () => {
	it('answers 404 with CORS headers, like every other route', async () => {
		const res = await send(new IncomingRequest('http://example.com/api/unknown', { headers: { Origin: 'http://localhost:3000' } }))

		expect(res.status).toBe(404)
		expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:3000')
	})
})

describe('pass-through keeps nothing', () => {
	it('does not log the request or the answer', async () => {
		mockUpstream({ data: [{ id: 'secret-record' }] })
		const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}))

		await send(post('/api/proxy/coinbase', { path: '/v2/accounts' }, { Authorization: `Bearer ${JWT}` }))
		await send(post('/api/proxy/etherscan', { chainid: '1', module: 'account', action: 'txlist', address: ADDRESS }, { 'X-Etherscan-Key': 'madeupkey123' }))

		for (const spy of spies) expect(spy).not.toHaveBeenCalled()
	})
})
