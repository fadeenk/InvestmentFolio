// Stateless pass-through to the exchange APIs (ADR 0002).
// It keeps no key, token, request or response, and it logs none of them.

const COINBASE_BASE = 'https://api.coinbase.com'
const ETHERSCAN_BASE = 'https://api.etherscan.io/v2/api'

export async function forwardToCoinbase(path: string, query: Record<string, string>, authorization: string): Promise<Response> {
	const search = new URLSearchParams(query).toString()
	return fetch(`${COINBASE_BASE}${path}${search ? `?${search}` : ''}`, {
		method: 'GET',
		headers: { accept: 'application/json', authorization },
	})
}

export async function forwardToEtherscan(params: Record<string, string>, apiKey: string): Promise<Response> {
	const search = new URLSearchParams({ ...params, apikey: apiKey }).toString()
	return fetch(`${ETHERSCAN_BASE}?${search}`, { method: 'GET', headers: { accept: 'application/json' } })
}
