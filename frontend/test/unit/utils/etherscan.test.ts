import { describe, expect, it, vi } from 'vitest'
import type { EtherscanConnection } from '~/types/vault'
import { fetchEtherscanRecords } from '~/utils/etherscan'
import type { EtherscanNormalTx } from '~/utils/cryptoTransactions'
import { ExchangeApiError } from '~/utils/exchangeProxy'

const ADDRESS = `0x${'a'.repeat(40)}`

const connection: EtherscanConnection = {
  id: 'x2',
  provider: 'etherscan',
  accountId: 'w1',
  lastSyncedAt: null,
  startDate: null,
  apiKey: 'madeupkey123',
  address: ADDRESS,
  chainId: 1,
  lastBlock: 500,
}

function normalTx(hash: string, block: number): EtherscanNormalTx {
  return { hash, from: ADDRESS, to: ADDRESS, value: '0', isError: '0', gasUsed: '0', gasPrice: '0', timeStamp: '1710072000', blockNumber: String(block) }
}

interface Sent {
  headers: Headers
  body: Record<string, string>
}

function fakeWorker(answer: (body: Record<string, string>) => unknown, sent: Sent[]) {
  return vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, string>
    sent.push({ headers: new Headers(init?.headers), body })
    return new Response(JSON.stringify(answer(body)), { status: 200 })
  }) as unknown as typeof fetch
}

const EMPTY = { status: '0', message: 'No transactions found', result: [] }

describe('fetchEtherscanRecords', () => {
  it('reads normal, internal and token transfers from the block after the last sync, with the key in a header', async () => {
    const sent: Sent[] = []
    const fetchImpl = fakeWorker(
      (body) => (body.action === 'txlist' ? { status: '1', message: 'OK', result: [normalTx('0x1', 510), normalTx('0x2', 520)] } : EMPTY),
      sent,
    )

    const result = await fetchEtherscanRecords(connection, { workerBase: 'https://worker.example', fetchImpl, delayMs: 0 })

    expect(result.normal.map((t) => t.hash)).toEqual(['0x1', '0x2'])
    expect(result.internal).toEqual([])
    expect(result.tokens).toEqual([])
    expect(result.lastBlock).toBe(520)
    expect(result.requests).toBe(3)
    expect(sent.map((s) => s.body.action)).toEqual(['txlist', 'txlistinternal', 'tokentx'])
    for (const call of sent) {
      expect(call.headers.get('x-etherscan-key')).toBe('madeupkey123')
      expect(call.body).toMatchObject({ chainid: '1', module: 'account', address: ADDRESS, startblock: '500', page: '1', sort: 'asc' })
      expect(JSON.stringify(call.body)).not.toContain('madeupkey123')
    }
  })

  it('keeps the old last block when there are no new records', async () => {
    const fetchImpl = fakeWorker(() => EMPTY, [])

    const result = await fetchEtherscanRecords(connection, { workerBase: 'https://worker.example', fetchImpl, delayMs: 0 })

    expect(result.lastBlock).toBe(500)
  })

  it('reads the next page when a page is full', async () => {
    const sent: Sent[] = []
    const fullPage = Array.from({ length: 1000 }, (_, i) => normalTx(`0xa${i}`, 600 + i))
    const fetchImpl = fakeWorker((body) => {
      if (body.action !== 'txlist') return EMPTY
      return body.page === '1' ? { status: '1', message: 'OK', result: fullPage } : { status: '1', message: 'OK', result: [normalTx('0xlast', 2000)] }
    }, sent)

    const result = await fetchEtherscanRecords(connection, { workerBase: 'https://worker.example', fetchImpl, delayMs: 0 })

    expect(result.normal).toHaveLength(1001)
    expect(sent.filter((s) => s.body.action === 'txlist').map((s) => s.body.page)).toEqual(['1', '2'])
    expect(result.lastBlock).toBe(2000)
  })

  it('fails with the text Etherscan gives for a bad key or a rate limit', async () => {
    const fetchImpl = fakeWorker(() => ({ status: '0', message: 'NOTOK', result: 'Invalid API Key' }), [])

    const failure = fetchEtherscanRecords(connection, { workerBase: 'https://worker.example', fetchImpl, delayMs: 0 })

    await expect(failure).rejects.toBeInstanceOf(ExchangeApiError)
    await expect(failure).rejects.toThrow('Invalid API Key')
  })

  it('fails when the Worker answers with an error status', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: 'Address is not valid' }), { status: 400 })) as unknown as typeof fetch

    await expect(fetchEtherscanRecords(connection, { workerBase: 'https://worker.example', fetchImpl, delayMs: 0 })).rejects.toThrow('Address is not valid')
  })
})
