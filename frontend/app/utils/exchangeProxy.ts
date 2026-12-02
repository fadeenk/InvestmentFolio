// ─────────────────────────────────────────────────────────────────────────────
// utils/exchangeProxy.ts
//
// Shared pieces of the exchange clients. The browser signs or keys each request
// and posts it to the Worker, which only passes it on and keeps nothing (ADR 0002).
// ─────────────────────────────────────────────────────────────────────────────

export interface ProxyContext {
  /** Worker base URL, with no trailing slash. */
  workerBase: string
  fetchImpl?: typeof fetch
  /** Milliseconds between two requests to one service. Default 250. */
  delayMs?: number
}

export class ExchangeApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ExchangeApiError'
    this.status = status
  }
}

export function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve()
}

/** The message of a failed Worker response: the `error` or `message` field, else the status. */
export async function errorMessage(res: Response, service: string): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
  const detail = typeof body.error === 'string' ? body.error : typeof body.message === 'string' ? body.message : ''
  const hint = res.status === 401 || res.status === 403 ? ' Check the key and its permissions (and the IP allow-list of a Coinbase key).' : ''
  return `${service} request failed (${res.status})${detail ? `: ${detail}` : ''}.${hint}`
}
