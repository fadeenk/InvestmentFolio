import { fetchFundProfiles, MAX_SYMBOLS } from '../services/fund.service'
import { MarketApiError } from '../types/market'
import { jsonError, jsonResponse } from '../utils/http'

// A ticker: letters, digits, dot, dash, caret, equals (BRK-B, ^GSPC, GC=F).
const SYMBOL = /^[A-Za-z0-9.^=-]{1,15}$/

export async function handleFundProfiles(request: Request): Promise<Response> {
	const raw = new URL(request.url).searchParams.get('symbols')
	if (!raw) return jsonError('Missing required parameter: symbols', 400)

	const symbols = [
		...new Set(
			raw
				.split(',')
				.map((s) => s.trim().toUpperCase())
				.filter(Boolean),
		),
	]
	if (symbols.length === 0) return jsonError('Missing required parameter: symbols', 400)
	if (symbols.length > MAX_SYMBOLS) return jsonError(`At most ${MAX_SYMBOLS} symbols per request`, 400)
	if (!symbols.every((s) => SYMBOL.test(s))) return jsonError('A symbol is not valid', 400)

	try {
		return jsonResponse(await fetchFundProfiles(symbols))
	} catch (error) {
		if (error instanceof MarketApiError) return jsonError(error.message, error.status, error.retryAfter)
		return jsonError('Unexpected worker error', 500)
	}
}
