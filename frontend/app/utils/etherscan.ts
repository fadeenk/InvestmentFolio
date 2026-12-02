// ─────────────────────────────────────────────────────────────────────────────
// utils/etherscan.ts
//
// Etherscan API v2 client for one address: normal, internal and token transfers.
// The browser posts the request, with the key in a header, to the Worker.
// The Worker builds the Etherscan URL, so no address or key is in a URL that a log could keep.
// ─────────────────────────────────────────────────────────────────────────────

import type { EtherscanConnection } from '@/types/vault'
import type { EtherscanInternalTx, EtherscanNormalTx, EtherscanTokenTx } from '@/utils/cryptoTransactions'
import { ExchangeApiError, errorMessage, sleep } from '@/utils/exchangeProxy'
import type { ProxyContext } from '@/utils/exchangeProxy'

const PAGE_SIZE = 1000
/** Etherscan serves at most 10,000 records per query window (page × offset). */
const MAX_PAGES = 10
const END_BLOCK = '999999999999'

type ListAction = 'txlist' | 'txlistinternal' | 'tokentx'

interface EtherscanResponse<T> {
  status: string
  message: string
  result: T[] | string
}

export interface EtherscanFetchResult {
  normal: EtherscanNormalTx[]
  internal: EtherscanInternalTx[]
  tokens: EtherscanTokenTx[]
  /** The highest block among the records, or the start block when there are none. */
  lastBlock: number
  requests: number
}

async function listAction<T extends { blockNumber: string }>(
  connection: EtherscanConnection,
  ctx: ProxyContext,
  action: ListAction,
  counter: { requests: number },
): Promise<T[]> {
  const fetchImpl = ctx.fetchImpl ?? fetch
  const all: T[] = []
  let startBlock = connection.lastBlock

  for (;;) {
    let windowFull = false
    let windowLast = startBlock
    for (let page = 1; page <= MAX_PAGES; page++) {
      const res = await fetchImpl(`${ctx.workerBase}/api/proxy/etherscan`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-etherscan-key': connection.apiKey },
        body: JSON.stringify({
          chainid: String(connection.chainId),
          module: 'account',
          action,
          address: connection.address,
          startblock: String(startBlock),
          endblock: END_BLOCK,
          page: String(page),
          offset: String(PAGE_SIZE),
          sort: 'asc',
        }),
      })
      counter.requests++
      if (!res.ok) throw new ExchangeApiError(await errorMessage(res, 'Etherscan'), res.status)
      const body = (await res.json()) as EtherscanResponse<T>

      if (!Array.isArray(body.result)) {
        // Status 0 with "No transactions found" is an empty list. Any other text is an error (a bad key, a rate limit).
        if (body.status === '0' && /no transactions found|no records found/i.test(body.message)) break
        throw new ExchangeApiError(`Etherscan: ${typeof body.result === 'string' && body.result ? body.result : body.message}`, 502)
      }
      all.push(...body.result)
      const last = body.result[body.result.length - 1]
      if (last) windowLast = Math.max(windowLast, Number(last.blockNumber) || 0)
      if (body.result.length < PAGE_SIZE) break
      if (page === MAX_PAGES) windowFull = true
      await sleep(ctx.delayMs ?? 250)
    }
    // A full window means more records follow: start the next window at the last block seen (repeats are skipped by external ID).
    if (!windowFull || windowLast <= startBlock) return all
    startBlock = windowLast
    await sleep(ctx.delayMs ?? 250)
  }
}

export async function fetchEtherscanRecords(connection: EtherscanConnection, ctx: ProxyContext): Promise<EtherscanFetchResult> {
  const counter = { requests: 0 }
  const normal = await listAction<EtherscanNormalTx>(connection, ctx, 'txlist', counter)
  await sleep(ctx.delayMs ?? 250)
  const internal = await listAction<EtherscanInternalTx>(connection, ctx, 'txlistinternal', counter)
  await sleep(ctx.delayMs ?? 250)
  const tokens = await listAction<EtherscanTokenTx>(connection, ctx, 'tokentx', counter)

  let lastBlock = connection.lastBlock
  for (const record of [...normal, ...internal, ...tokens]) lastBlock = Math.max(lastBlock, Number(record.blockNumber) || 0)
  return { normal, internal, tokens, lastBlock, requests: counter.requests }
}
