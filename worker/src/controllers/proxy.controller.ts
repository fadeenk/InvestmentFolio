import { forwardToCoinbase, forwardToEtherscan } from '../services/proxy.service'
import { jsonError } from '../utils/http'

const TOKEN_VALUE = /^[A-Za-z0-9_-]{1,64}$/
const CURSOR_VALUE = /^[A-Za-z0-9_+/=-]{1,256}$/

interface AllowedCoinbaseRead {
	path: RegExp
	query: ReadonlyMap<string, RegExp>
}

const ALLOWED_COINBASE_READS: readonly AllowedCoinbaseRead[] = [
	{
		path: /^\/v2\/accounts(\/[A-Za-z0-9-]{1,64}\/transactions)?$/,
		query: new Map([
			['limit', TOKEN_VALUE],
			['starting_after', TOKEN_VALUE],
		]),
	},
	{
		path: /^\/api\/v3\/brokerage\/accounts$/,
		query: new Map([
			['limit', TOKEN_VALUE],
			['cursor', CURSOR_VALUE],
		]),
	},
]
const BEARER_JWT = /^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/

const ETHERSCAN_ACTIONS = new Set(['txlist', 'txlistinternal', 'tokentx'])
const ETHERSCAN_NUMBER_KEYS = ['chainid', 'startblock', 'endblock', 'page', 'offset'] as const
const ETHEREUM_ADDRESS = /^0x[0-9a-fA-F]{40}$/
const DIGITS = /^\d{1,12}$/

async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
	try {
		const body: unknown = await request.json()
		return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null
	} catch {
		return null
	}
}

function passThrough(upstream: Response): Response {
	return new Response(upstream.body, {
		status: upstream.status,
		headers: { 'content-type': upstream.headers.get('content-type') ?? 'application/json; charset=utf-8' },
	})
}

export async function handleCoinbaseProxy(request: Request): Promise<Response> {
	const authorization = request.headers.get('Authorization') ?? ''
	if (!BEARER_JWT.test(authorization)) return jsonError('Missing or malformed Authorization header', 401)

	const body = await readJsonObject(request)
	if (!body) return jsonError('Body must be a JSON object', 400)

	const path = body.path
	const allowed = typeof path === 'string' ? ALLOWED_COINBASE_READS.find((read) => read.path.test(path)) : undefined
	if (typeof path !== 'string' || !allowed) return jsonError('Path is not allowed', 400)

	const query: Record<string, string> = {}
	const rawQuery = body.query ?? {}
	if (typeof rawQuery !== 'object' || rawQuery === null || Array.isArray(rawQuery)) return jsonError('Query must be an object', 400)
	for (const [key, value] of Object.entries(rawQuery)) {
		if (typeof value !== 'string' || !allowed.query.get(key)?.test(value)) return jsonError(`Query parameter not allowed: ${key}`, 400)
		query[key] = value
	}

	try {
		return passThrough(await forwardToCoinbase(path, query, authorization))
	} catch {
		return jsonError('Coinbase is not reachable', 502)
	}
}

export async function handleEtherscanProxy(request: Request): Promise<Response> {
	const apiKey = request.headers.get('X-Etherscan-Key') ?? ''
	if (!TOKEN_VALUE.test(apiKey)) return jsonError('Missing or malformed X-Etherscan-Key header', 401)

	const body = await readJsonObject(request)
	if (!body) return jsonError('Body must be a JSON object', 400)

	if (body.module !== 'account' || typeof body.action !== 'string' || !ETHERSCAN_ACTIONS.has(body.action)) return jsonError('Action is not allowed', 400)
	if (typeof body.address !== 'string' || !ETHEREUM_ADDRESS.test(body.address)) return jsonError('Address is not valid', 400)
	if (body.sort !== undefined && body.sort !== 'asc' && body.sort !== 'desc') return jsonError('Sort is not valid', 400)

	const params: Record<string, string> = { module: 'account', action: body.action, address: body.address, sort: body.sort === 'desc' ? 'desc' : 'asc' }
	for (const key of ETHERSCAN_NUMBER_KEYS) {
		const value = body[key]
		if (value === undefined) continue
		if (typeof value !== 'string' || !DIGITS.test(value)) return jsonError(`Parameter is not valid: ${key}`, 400)
		params[key] = value
	}
	if (!params.chainid) return jsonError('Missing parameter: chainid', 400)

	try {
		return passThrough(await forwardToEtherscan(params, apiKey))
	} catch {
		return jsonError('Etherscan is not reachable', 502)
	}
}
