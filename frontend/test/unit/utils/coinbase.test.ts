import { generateKeyPairSync, verify } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { CoinbaseConnection } from '~/types/vault'
import { COINBASE_HOST, fetchCoinbaseRecords, pemToPkcs8, signCoinbaseJwt } from '~/utils/coinbase'
import type { CoinbaseTransactionRecord } from '~/utils/cryptoTransactions'
import { ExchangeApiError } from '~/utils/exchangeProxy'

// A throwaway key, made for each run. Nothing here is a real key.
const KEY_PAIR = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const SEC1_PEM = KEY_PAIR.privateKey.export({ type: 'sec1', format: 'pem' }) as string
const PKCS8_PEM = KEY_PAIR.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
const KEY_NAME = 'organizations/org-1/apiKeys/key-1'

function decodePart(part: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>
}

function isValidSignature(jwt: string): boolean {
  const [header, claims, signature] = jwt.split('.') as [string, string, string]
  return verify('sha256', Buffer.from(`${header}.${claims}`), { key: KEY_PAIR.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))
}

describe('signCoinbaseJwt', () => {
  const base = { keyName: KEY_NAME, method: 'get', host: COINBASE_HOST, path: '/v2/accounts', nowSec: 1_700_000_000 }

  it('signs an ES256 token for the request that lasts 2 minutes', async () => {
    const jwt = await signCoinbaseJwt({ ...base, privateKey: SEC1_PEM })
    const [header, claims] = jwt.split('.') as [string, string]

    expect(decodePart(header)).toMatchObject({ alg: 'ES256', kid: KEY_NAME, typ: 'JWT' })
    expect(String(decodePart(header).nonce)).toMatch(/^[0-9a-f]{32}$/)
    expect(decodePart(claims)).toEqual({ sub: KEY_NAME, iss: 'cdp', nbf: 1_700_000_000, exp: 1_700_000_120, uri: 'GET api.coinbase.com/v2/accounts' })
    expect(isValidSignature(jwt)).toBe(true)
  })

  it('reads a PKCS8 key as well', async () => {
    expect(isValidSignature(await signCoinbaseJwt({ ...base, privateKey: PKCS8_PEM }))).toBe(true)
  })

  it('reads a key whose newlines were copied as the two characters backslash and n', async () => {
    const escaped = SEC1_PEM.trim().replace(/\n/g, '\\n')

    expect(isValidSignature(await signCoinbaseJwt({ ...base, privateKey: escaped }))).toBe(true)
  })

  it('gives each token its own nonce', async () => {
    const a = await signCoinbaseJwt({ ...base, privateKey: SEC1_PEM })
    const b = await signCoinbaseJwt({ ...base, privateKey: SEC1_PEM })

    expect(decodePart(a.split('.')[0]!).nonce).not.toBe(decodePart(b.split('.')[0]!).nonce)
  })

  it('leaves the query out of the signed uri', async () => {
    const jwt = await signCoinbaseJwt({ ...base, path: '/v2/accounts/abc/transactions', privateKey: SEC1_PEM })

    expect(decodePart(jwt.split('.')[1]!).uri).toBe('GET api.coinbase.com/v2/accounts/abc/transactions')
  })

  it('refuses text that is not a PEM key, and key types it cannot use', () => {
    expect(() => pemToPkcs8('not a key')).toThrow('PEM')
    expect(() => pemToPkcs8('-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----')).toThrow('Unsupported')
  })
})

describe('fetchCoinbaseRecords', () => {
  const connection: CoinbaseConnection = {
    id: 'x1',
    provider: 'coinbase',
    accountId: 'w1',
    lastSyncedAt: null,
    startDate: null,
    keyName: KEY_NAME,
    privateKey: SEC1_PEM,
  }

  function record(id: string): CoinbaseTransactionRecord {
    return {
      id,
      type: 'buy',
      status: 'completed',
      amount: { amount: '1', currency: 'BTC' },
      native_amount: { amount: '100', currency: 'USD' },
      created_at: '2024-03-10T12:00:00Z',
    }
  }

  interface Call {
    path: string
    query: Record<string, string>
    authorization: string
  }

  function fakeWorker(routes: Record<string, (query: Record<string, string>) => unknown>, calls: Call[], status = 200) {
    return vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { path: string; query: Record<string, string> }
      calls.push({ path: body.path, query: body.query, authorization: new Headers(init?.headers).get('authorization') ?? '' })
      const handler = routes[body.path]
      return new Response(JSON.stringify(handler ? handler(body.query) : { error: 'unknown route' }), { status: handler ? status : 404 })
    }) as unknown as typeof fetch
  }

  it('reads every account and follows the cursor of each', async () => {
    const calls: Call[] = []
    const fetchImpl = fakeWorker(
      {
        '/v2/accounts': () => ({ data: [{ id: 'acc-1' }, { id: 'acc-2' }], pagination: { next_starting_after: null } }),
        '/v2/accounts/acc-1/transactions': (q) =>
          q.starting_after
            ? { data: [record('t3')], pagination: { next_starting_after: null } }
            : { data: [record('t1'), record('t2')], pagination: { next_starting_after: 't2' } },
        '/v2/accounts/acc-2/transactions': () => ({ data: [record('t4')], pagination: {} }),
      },
      calls,
    )

    const result = await fetchCoinbaseRecords(connection, { workerBase: 'https://worker.example', fetchImpl, delayMs: 0 }, new Set())

    expect(result.records.map((r) => r.id)).toEqual(['t1', 't2', 't3', 't4'])
    expect(result.accounts).toBe(2)
    expect(result.requests).toBe(5)
    expect(calls.find((c) => c.path.endsWith('acc-1/transactions') && c.query.starting_after)?.query.starting_after).toBe('t2')
    for (const call of calls) expect(call.authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/)
  })

  it('leaves fiat wallets out, so USD never becomes a coin', async () => {
    const calls: Call[] = []
    const fetchImpl = fakeWorker(
      {
        '/v2/accounts': () => ({
          data: [
            { id: 'usd-wallet', type: 'fiat', currency: { code: 'USD', type: 'fiat' } },
            { id: 'eur-wallet', type: 'wallet', currency: { code: 'EUR', type: 'fiat' } },
            { id: 'acc-1', type: 'wallet', currency: { code: 'BTC', type: 'crypto' } },
          ],
        }),
        '/v2/accounts/acc-1/transactions': () => ({ data: [record('t1')], pagination: {} }),
      },
      calls,
    )

    const result = await fetchCoinbaseRecords(connection, { workerBase: 'https://worker.example', fetchImpl, delayMs: 0 }, new Set())

    expect(calls.map((c) => c.path)).toEqual(['/v2/accounts', '/v2/accounts/acc-1/transactions', '/api/v3/brokerage/accounts'])
    expect(result.accounts).toBe(1)
    expect(result.fiatAccountsSkipped).toBe(2)
    expect(result.records.map((r) => r.id)).toEqual(['t1'])
  })

  it('reads the USD of every brokerage page with its own query, and signs the path without it', async () => {
    const calls: Call[] = []
    const usd = (uuid: string) => ({
      uuid,
      type: 'ACCOUNT_TYPE_FIAT',
      currency: 'USD',
      available_balance: { value: '1.5', currency: 'USD' },
      hold: { value: '20', currency: 'USD' },
    })
    const fetchImpl = fakeWorker(
      {
        '/v2/accounts': () => ({ data: [] }),
        '/api/v3/brokerage/accounts': (q) =>
          q.cursor ? { accounts: [usd('b')], has_next: false, cursor: '' } : { accounts: [usd('a')], has_next: true, cursor: 'next' },
      },
      calls,
    )

    const result = await fetchCoinbaseRecords(connection, { workerBase: 'https://worker.example', fetchImpl, delayMs: 0 }, new Set())

    expect([...result.usdWallets!]).toEqual([
      ['a', 21.5],
      ['b', 21.5],
    ])
    const cashCalls = calls.filter((c) => c.path === '/api/v3/brokerage/accounts')
    expect(cashCalls.map((c) => c.query)).toEqual([{ limit: '250' }, { limit: '250', cursor: 'next' }])
    for (const { authorization } of cashCalls)
      expect(decodePart(authorization.replace('Bearer ', '').split('.')[1]!).uri).toBe('GET api.coinbase.com/api/v3/brokerage/accounts')
  })

  it('also stops at a page of records that are known or are of a type that is never saved', async () => {
    const calls: Call[] = []
    const skipped = { ...record('s1'), type: 'fiat_deposit' }
    const fetchImpl = fakeWorker(
      {
        '/v2/accounts': () => ({ data: [{ id: 'acc-1' }] }),
        '/v2/accounts/acc-1/transactions': () => ({ data: [skipped, record('old-1')], pagination: { next_starting_after: 'old-1' } }),
      },
      calls,
    )

    await fetchCoinbaseRecords(connection, { workerBase: 'https://worker.example', fetchImpl, delayMs: 0 }, new Set(['coinbase:old-1']))

    expect(calls.filter((c) => c.path.endsWith('/transactions'))).toHaveLength(1)
  })

  it('posts to the Worker proxy and never to Coinbase directly', async () => {
    const calls: Call[] = []
    const fetchImpl = fakeWorker({ '/v2/accounts': () => ({ data: [] }) }, calls)

    await fetchCoinbaseRecords(connection, { workerBase: 'https://worker.example', fetchImpl, delayMs: 0 }, new Set())

    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!
    expect(url).toBe('https://worker.example/api/proxy/coinbase')
    expect((init as RequestInit).method).toBe('POST')
  })

  it('stops paging an account at a page that holds only records it already has', async () => {
    const calls: Call[] = []
    const fetchImpl = fakeWorker(
      {
        '/v2/accounts': () => ({ data: [{ id: 'acc-1' }] }),
        '/v2/accounts/acc-1/transactions': () => ({ data: [record('old-1'), record('old-2')], pagination: { next_starting_after: 'old-2' } }),
      },
      calls,
    )

    const result = await fetchCoinbaseRecords(
      connection,
      { workerBase: 'https://worker.example', fetchImpl, delayMs: 0 },
      new Set(['coinbase:old-1', 'coinbase:old-2']),
    )

    expect(calls.filter((c) => c.path.endsWith('/transactions'))).toHaveLength(1)
    expect(result.records).toHaveLength(2)
  })

  it('returns the id of every account of the key, fiat wallets too', async () => {
    const fetchImpl = fakeWorker(
      {
        '/v2/accounts': () => ({ data: [{ id: 'usd-wallet', type: 'fiat' }, { id: 'acc-1' }, { id: 'acc-vault', type: 'vault' }] }),
        '/v2/accounts/acc-1/transactions': () => ({ data: [], pagination: {} }),
        '/v2/accounts/acc-vault/transactions': () => ({ data: [], pagination: {} }),
      },
      [],
    )

    const result = await fetchCoinbaseRecords(connection, { workerBase: 'https://worker.example', fetchImpl, delayMs: 0 }, new Set())

    expect(result.accountIds).toEqual(['usd-wallet', 'acc-1', 'acc-vault'])
  })

  it('reads every page when asked for a full read, even pages it already has', async () => {
    const calls: Call[] = []
    const fetchImpl = fakeWorker(
      {
        '/v2/accounts': () => ({ data: [{ id: 'acc-1' }] }),
        '/v2/accounts/acc-1/transactions': (q) =>
          q.starting_after ? { data: [record('older')], pagination: {} } : { data: [record('old-1')], pagination: { next_starting_after: 'old-1' } },
      },
      calls,
    )

    const result = await fetchCoinbaseRecords(connection, { workerBase: 'https://worker.example', fetchImpl, delayMs: 0 }, new Set(['coinbase:old-1']), {
      fullRead: true,
    })

    expect(calls.filter((c) => c.path.endsWith('/transactions'))).toHaveLength(2)
    expect(result.records.map((r) => r.id)).toEqual(['old-1', 'older'])
  })

  it('keeps paging when a page holds a new record', async () => {
    const calls: Call[] = []
    const fetchImpl = fakeWorker(
      {
        '/v2/accounts': () => ({ data: [{ id: 'acc-1' }] }),
        '/v2/accounts/acc-1/transactions': (q) =>
          q.starting_after
            ? { data: [record('old-1')], pagination: {} }
            : { data: [record('new-1'), record('old-1')], pagination: { next_starting_after: 'old-1' } },
      },
      calls,
    )

    const result = await fetchCoinbaseRecords(connection, { workerBase: 'https://worker.example', fetchImpl, delayMs: 0 }, new Set(['coinbase:old-1']))

    expect(calls.filter((c) => c.path.endsWith('/transactions'))).toHaveLength(2)
    expect(result.records.map((r) => r.id)).toEqual(['new-1', 'old-1', 'old-1'])
  })

  it('fails with the status and a hint when Coinbase refuses the key', async () => {
    const fetchImpl = fakeWorker({ '/v2/accounts': () => ({ errors: [{ message: 'Unauthorized' }] }) }, [], 401)

    const failure = fetchCoinbaseRecords(connection, { workerBase: 'https://worker.example', fetchImpl, delayMs: 0 }, new Set())

    await expect(failure).rejects.toBeInstanceOf(ExchangeApiError)
    await expect(failure).rejects.toMatchObject({ status: 401, message: expect.stringContaining('401') })
  })
})
