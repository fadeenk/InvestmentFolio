import { generateKeyPairSync } from 'node:crypto'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useCryptoStore, historyRangeFor } from '~/stores/crypto.store'
import { useVaultStore } from '~/stores/vault.store'
import { AssetKind, AssetType, ImportSource, TransactionType } from '~/types/enums'
import { VaultStatus } from '~/types/vault'
import type { CoinbaseTransactionRecord, EtherscanNormalTx } from '~/utils/cryptoTransactions'
import { todayISO } from '~/utils/netWorth'
import { cryptoAccount, cryptoPayload } from '../../helpers/crypto'

// A throwaway key made for each run. Nothing here is a real key.
const PRIVATE_KEY = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'sec1', format: 'pem' }) as string
const ADDRESS = `0x${'a'.repeat(40)}`
const OTHER = `0x${'b'.repeat(40)}`

type WorkerGlobal = typeof globalThis & { __FOLIO_WORKER_URL__?: string }

function coinbaseRecord(id: string, type: string, coin: string, amount: string, usd: string, createdAt: string): CoinbaseTransactionRecord {
  return { id, type, status: 'completed', amount: { amount, currency: coin }, native_amount: { amount: usd, currency: 'USD' }, created_at: createdAt }
}

interface FakeServices {
  coinbase?: { accounts: string[]; records: Record<string, CoinbaseTransactionRecord[]>; status?: number }
  etherscan?: { normal: EtherscanNormalTx[] }
  /** Yahoo candles by symbol; a symbol that is missing answers 404. */
  history?: Record<string, Array<{ date: string; close: number }>>
}

function fakeFetch(services: FakeServices, log: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status })

    if (url.endsWith('/api/proxy/coinbase')) {
      const { path } = JSON.parse(String(init?.body)) as { path: string }
      log.push(`coinbase ${path}`)
      const coinbase = services.coinbase
      if (!coinbase) return json({ error: 'no service' }, 500)
      if (coinbase.status && coinbase.status !== 200) return json({ errors: [{ message: 'Unauthorized' }] }, coinbase.status)
      if (path === '/v2/accounts') return json({ data: coinbase.accounts.map((id) => ({ id })), pagination: {} })
      const accountId = /accounts\/([^/]+)\/transactions/.exec(path)?.[1] ?? ''
      return json({ data: coinbase.records[accountId] ?? [], pagination: {} })
    }

    if (url.endsWith('/api/proxy/etherscan')) {
      const { action } = JSON.parse(String(init?.body)) as { action: string }
      log.push(`etherscan ${action}`)
      const result = action === 'txlist' ? (services.etherscan?.normal ?? []) : []
      return json(result.length > 0 ? { status: '1', message: 'OK', result } : { status: '0', message: 'No transactions found', result: [] })
    }

    if (url.includes('/api/market/history')) {
      const symbol = new URL(url).searchParams.get('symbol') ?? ''
      log.push(`history ${symbol}`)
      const candles = services.history?.[symbol]
      return candles ? json({ symbol, candles }) : json({ error: 'not found' }, 404)
    }
    return json({ error: 'unexpected' }, 404)
  }) as typeof fetch
}

function setup() {
  setActivePinia(createPinia())
  const vault = useVaultStore()
  vault.payload = cryptoPayload({ assets: [cryptoAccount('w1', 'Sample exchange'), cryptoAccount('w2', 'Sample wallet')] })
  vault.status = VaultStatus.UNLOCKED
  return { vault, crypto: useCryptoStore() }
}

beforeEach(() => {
  ;(globalThis as WorkerGlobal).__FOLIO_WORKER_URL__ = 'https://worker.example'
})

afterEach(() => {
  delete (globalThis as WorkerGlobal).__FOLIO_WORKER_URL__
})

describe('crypto store: accounts and connections', () => {
  it('adds a crypto account that is calculated from positions', () => {
    const { vault, crypto } = setup()

    const id = crypto.addAccount('  Sample cold wallet ')

    const account = vault.payload!.assets.find((a) => a.id === id)!
    expect(account).toMatchObject({
      kind: AssetKind.Crypto,
      displayName: 'Sample cold wallet',
      ownerId: 'o1',
      sharePct: 100,
      closedOn: null,
      valuationMode: 'calculated',
    })
    expect(crypto.accounts.map((a) => a.id)).toContain(id)
  })

  it('refuses an empty name and an unknown owner', () => {
    const { crypto } = setup()

    expect(() => crypto.addAccount('   ')).toThrow('Name is required')
    expect(() => crypto.addAccount('Sample', 'nobody')).toThrow('Owner not found')
  })

  it('keeps a connection in the file, and removes it', () => {
    const { vault, crypto } = setup()

    const id = crypto.addCoinbaseConnection({ accountId: 'w1', keyName: ' organizations/o/apiKeys/k ', privateKey: PRIVATE_KEY })
    const etherscanId = crypto.addEtherscanConnection({ accountId: 'w2', apiKey: ' madeupkey ', address: ADDRESS })

    expect(vault.payload!.exchangeConnections).toHaveLength(2)
    expect(vault.payload!.exchangeConnections[0]).toMatchObject({
      id,
      provider: 'coinbase',
      accountId: 'w1',
      keyName: 'organizations/o/apiKeys/k',
      lastSyncedAt: null,
    })
    expect(vault.payload!.exchangeConnections[1]).toMatchObject({ id: etherscanId, provider: 'etherscan', apiKey: 'madeupkey', chainId: 1, lastBlock: 0 })

    crypto.removeConnection(id)
    expect(vault.payload!.exchangeConnections.map((c) => c.id)).toEqual([etherscanId])
  })

  it('refuses a connection for an account that is not a crypto account, or a bad address', () => {
    const { vault, crypto } = setup()
    vault.payload!.assets.push({ ...cryptoAccount('cash1'), kind: AssetKind.Cash })

    expect(() => crypto.addCoinbaseConnection({ accountId: 'cash1', keyName: 'k', privateKey: 'p' })).toThrow('crypto account')
    expect(() => crypto.addEtherscanConnection({ accountId: 'w1', apiKey: 'k', address: '0x123' })).toThrow('0x followed by 40')
    expect(() => crypto.addCoinbaseConnection({ accountId: 'w1', keyName: '', privateKey: 'p' })).toThrow('key name')
  })
})

describe('crypto store: Coinbase sync', () => {
  const records = {
    'acc-btc': [
      coinbaseRecord('cb-2', 'sell', 'BTC', '-0.4', '-12000.00', '2024-04-01T12:00:00Z'),
      coinbaseRecord('cb-1', 'buy', 'BTC', '1', '20000.00', '2024-03-01T12:00:00Z'),
    ],
  }

  it('adds the records, builds the lots and values the account', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })

    const result = await crypto.syncAll(fakeFetch({ coinbase: { accounts: ['acc-btc'], records }, history: {} }))

    expect(result?.connections[0]).toMatchObject({ added: 2, duplicates: 0, error: null, accountName: 'Sample exchange' })
    expect(crypto.state).toBe('done')
    const payload = vault.payload!
    expect(payload.transactions.map((t) => t.externalId).sort()).toEqual(['coinbase:cb-1', 'coinbase:cb-2'])
    expect(payload.transactions.every((t) => t.importSource === ImportSource.COINBASE_SYNC && t.accountId === 'w1')).toBe(true)
    expect(payload.closedLots).toHaveLength(1)
    expect(payload.closedLots[0]).toMatchObject({ proceeds: 12000, costBasis: 8000, realizedGainLoss: 4000, taxYear: 2024 })
    expect(payload.positions[0]).toMatchObject({ symbol: 'BTC', quantity: 0.6, avgCost: 20000 })
    const account = payload.assets.find((a) => a.id === 'w1')!
    expect(account).toMatchObject({ currentBalance: 18000 })
    expect(payload.exchangeConnections[0]!.lastSyncedAt).not.toBeNull()
    expect(payload.lastSyncSummary).toMatchObject({ transactionsAdded: 2, accountsSynced: 1, errors: [] })
    expect(vault.isDirty).toBe(true)
  })

  it('skips records whose exchange ID is already in the file', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })
    const fetchImpl = fakeFetch({ coinbase: { accounts: ['acc-btc'], records } })

    await crypto.syncAll(fetchImpl)
    const second = await crypto.syncAll(fetchImpl)

    expect(second?.connections[0]).toMatchObject({ added: 0 })
    expect(vault.payload!.transactions).toHaveLength(2)
    expect(vault.payload!.closedLots).toHaveLength(1)
  })

  it('adds only the new record when the exchange has one more', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })
    await crypto.syncAll(fakeFetch({ coinbase: { accounts: ['acc-btc'], records } }))

    const more = { 'acc-btc': [coinbaseRecord('cb-3', 'staking_reward', 'BTC', '0.001', '60.00', '2024-05-01T12:00:00Z'), ...records['acc-btc']!] }
    const result = await crypto.syncAll(fakeFetch({ coinbase: { accounts: ['acc-btc'], records: more } }))

    expect(result?.connections[0]).toMatchObject({ added: 1, duplicates: 2 })
    expect(vault.payload!.dividends.map((d) => d.incomeType)).toEqual([TransactionType.Staking])
    expect(vault.payload!.dividends[0]!.amount).toBeCloseTo(60, 6)
  })

  it('prices rewards from Yahoo, because Coinbase rounds their USD value to cents', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })
    const records = {
      a: [
        coinbaseRecord('r1', 'staking_reward', 'ETH2', '0.001', '0.00', '2024-03-10T12:00:00Z'),
        coinbaseRecord('r2', 'earn_payout', 'ETH', '0.002', '9.99', '2024-03-10T12:30:00Z'),
      ],
    }
    const history = {
      'ETH-USD': [
        { date: '2024-03-09', close: 1900 },
        { date: '2024-03-10', close: 2000 },
      ],
    }

    const result = await crypto.syncAll(fakeFetch({ coinbase: { accounts: ['a'], records }, history }))

    expect(result?.connections[0]).toMatchObject({ added: 2, withoutPrice: 0 })
    expect(vault.payload!.transactions.map((t) => [t.symbol, t.price])).toEqual([
      ['ETH', 2000],
      ['ETH', 2000],
    ])
    expect(vault.payload!.dividends.map((d) => d.amount).sort((a, b) => a - b)).toEqual([2, 4])
  })

  it('reports a refused key and keeps the file as it was', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })

    const result = await crypto.syncAll(fakeFetch({ coinbase: { accounts: [], records: {}, status: 401 } }))

    expect(result?.connections[0]!.error).toContain('401')
    expect(crypto.state).toBe('error')
    expect(crypto.lastError).toContain('401')
    expect(vault.payload!.transactions).toEqual([])
    expect(vault.payload!.exchangeConnections[0]!.lastSyncedAt).toBeNull()
  })

  it('does nothing without a connection', async () => {
    const { crypto } = setup()

    expect(await crypto.syncAll(fakeFetch({}))).toBeNull()
    expect(crypto.lastError).toContain('Add a Coinbase or Etherscan connection')
  })

  it('does nothing when the file is locked', async () => {
    setActivePinia(createPinia())

    expect(await useCryptoStore().syncAll(fakeFetch({}))).toBeNull()
  })

  it('sends every request through the Worker', async () => {
    const { crypto } = setup()
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })
    const urls: string[] = []
    const inner = fakeFetch({ coinbase: { accounts: ['acc-btc'], records } })
    const spy = (async (input: RequestInfo | URL, init?: RequestInit) => {
      urls.push(String(input))
      return inner(input, init)
    }) as typeof fetch

    await crypto.syncAll(spy)

    expect(urls.length).toBeGreaterThan(0)
    expect(urls.every((u) => u.startsWith('https://worker.example/api/'))).toBe(true)
  })
})

describe('crypto store: Etherscan sync and transfers between wallets', () => {
  const etherscanTx: EtherscanNormalTx = {
    hash: '0xh1',
    from: OTHER,
    to: ADDRESS,
    value: '1000000000000000000',
    isError: '0',
    gasUsed: '0',
    gasPrice: '0',
    timeStamp: '1710072000', // 2024-03-10 12:00 UTC
    blockNumber: '19400000',
  }
  const history = {
    'ETH-USD': [
      { date: '2024-03-09', close: 1900 },
      { date: '2024-03-10', close: 2000 },
    ],
  }

  it('prices the records from Yahoo, saves the last block, and keeps Yahoo prices in the file', async () => {
    const { vault, crypto } = setup()
    crypto.addEtherscanConnection({ accountId: 'w2', apiKey: 'madeupkey', address: ADDRESS })

    const result = await crypto.syncAll(fakeFetch({ etherscan: { normal: [etherscanTx] }, history }))

    expect(result?.connections[0]).toMatchObject({ added: 1, withoutPrice: 0, error: null })
    const tx = vault.payload!.transactions[0]!
    expect(tx).toMatchObject({ externalId: 'etherscan:tx:0xh1', symbol: 'ETH', quantity: 1, price: 2000, importSource: ImportSource.ETHERSCAN_SYNC })
    expect(vault.payload!.priceHistory['ETH-USD']).toEqual(history['ETH-USD'])
    const connection = vault.payload!.exchangeConnections[0]!
    expect(connection).toMatchObject({ lastBlock: 19400000 })
  })

  it('moves the cost to the wallet when a Coinbase send arrives at the Etherscan address', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })
    crypto.addEtherscanConnection({ accountId: 'w2', apiKey: 'madeupkey', address: ADDRESS })
    const records = {
      'acc-eth': [
        coinbaseRecord('cb-9', 'send', 'ETH', '-1', '-1990.00', '2024-03-10T11:50:00Z'),
        coinbaseRecord('cb-8', 'buy', 'ETH', '2', '3000.00', '2024-03-01T12:00:00Z'),
      ],
    }

    const result = await crypto.syncAll(fakeFetch({ coinbase: { accounts: ['acc-eth'], records }, etherscan: { normal: [etherscanTx] }, history }))

    expect(result?.transfersLinked).toBe(1)
    const payload = vault.payload!
    expect(payload.closedLots).toEqual([])
    expect(payload.positions.find((p) => p.accountId === 'w1')).toMatchObject({ quantity: 1, avgCost: 1500 })
    expect(payload.positions.find((p) => p.accountId === 'w2')).toMatchObject({ quantity: 1, avgCost: 1500 })
    const links = payload.transactions.map((t) => t.linkId).filter(Boolean)
    expect(links).toHaveLength(2)
    expect(links[0]).toBe(links[1])
  })

  it('still syncs the other connections when one fails', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })
    crypto.addEtherscanConnection({ accountId: 'w2', apiKey: 'madeupkey', address: ADDRESS })

    const result = await crypto.syncAll(fakeFetch({ coinbase: { accounts: [], records: {}, status: 403 }, etherscan: { normal: [etherscanTx] }, history }))

    expect(result?.connections.map((r) => Boolean(r.error))).toEqual([true, false])
    expect(vault.payload!.transactions).toHaveLength(1)
    expect(crypto.state).toBe('error')
    expect(vault.payload!.lastSyncSummary?.errors).toHaveLength(1)
  })

  it('lists the coins that Yahoo does not know', async () => {
    const { crypto } = setup()
    crypto.addEtherscanConnection({ accountId: 'w2', apiKey: 'madeupkey', address: ADDRESS })

    const result = await crypto.syncAll(fakeFetch({ etherscan: { normal: [etherscanTx] }, history: {} }))

    expect(result?.unlistedCoins).toEqual(['ETH'])
    expect(result?.connections[0]).toMatchObject({ withoutPrice: 1 })
  })
})

describe('crypto store: prices and worthless coins', () => {
  function withBitcoin() {
    const ctx = setup()
    ctx.vault.payload!.transactions.push({
      id: 'tx-a',
      externalId: null,
      accountId: 'w1',
      type: TransactionType.Buy,
      assetType: AssetType.Crypto,
      symbol: 'BTC',
      description: '',
      quantity: 2,
      price: 100,
      date: '2024-01-01T12:00:00',
      fees: 0,
      importSource: ImportSource.MANUAL,
      importedAt: '2024-01-01T00:00:00.000Z',
      notes: null,
      matchedLotIds: [],
    })
    return ctx
  }

  it('saves Yahoo daily closes and values the Position at the newest one', async () => {
    const { vault, crypto } = withBitcoin()

    const unlisted = await crypto.refreshPrices(fakeFetch({ history: { 'BTC-USD': [{ date: todayISO(), close: 250 }] } }))

    expect(unlisted).toEqual([])
    expect(vault.payload!.priceHistory['BTC-USD']).toEqual([{ date: todayISO(), close: 250 }])
    expect(vault.payload!.positions[0]).toMatchObject({ symbol: 'BTC', currentPrice: 250, marketValue: 500 })
    expect(crypto.coins[0]).toMatchObject({ symbol: 'BTC', quantity: 2, marketValue: 500 })
    expect(crypto.coins[0]!.price).toMatchObject({ source: 'yahoo', isOld: false })
  })

  it('names a coin that Yahoo does not list, and keeps the price of the own trades', async () => {
    const { vault, crypto } = withBitcoin()

    const unlisted = await crypto.refreshPrices(fakeFetch({ history: {} }))

    expect(unlisted).toEqual(['BTC'])
    expect(vault.payload!.positions[0]).toMatchObject({ currentPrice: 100, marketValue: 200 })
    expect(crypto.priceState).toBe('done')
  })

  it('shows "price is old" for a coin whose newest price is older than a week', async () => {
    const { vault, crypto } = withBitcoin()
    vault.payload!.priceHistory['BTC-USD'] = [{ date: '2020-01-01', close: 7000 }]

    expect(crypto.coins).toEqual([])
    await crypto.refreshPrices(fakeFetch({ history: {} }))

    expect(crypto.coins[0]!.price).toMatchObject({ price: 7000, isOld: true, asOf: '2020-01-01' })
    expect(crypto.coins[0]!.marketValue).toBe(14000)
  })

  it('does not fetch a coin whose price is from today', async () => {
    const { vault, crypto } = withBitcoin()
    vault.payload!.priceHistory['BTC-USD'] = [{ date: todayISO(), close: 5 }]
    const log: string[] = []

    await crypto.refreshPrices(fakeFetch({ history: {} }, log))

    expect(log).toEqual([])
  })

  it('marks a coin worthless and back', () => {
    const { vault, crypto } = withBitcoin()

    crypto.setWorthless('btc', true)
    expect(vault.payload!.worthlessCoins).toEqual(['BTC'])
    expect(vault.payload!.positions[0]).toMatchObject({ marketValue: 0 })
    expect(vault.payload!.assets.find((a) => a.id === 'w1')).toMatchObject({ currentBalance: 0 })
    expect(crypto.coins[0]!.price.worthless).toBe(true)

    crypto.setWorthless('BTC', false)
    expect(vault.payload!.worthlessCoins).toEqual([])
    expect(vault.payload!.positions[0]).toMatchObject({ marketValue: 200 })
  })

  it('picks a longer history range for an older coin', () => {
    expect(historyRangeFor(3)).toBe('5d')
    expect(historyRangeFor(30)).toBe('1mo')
    expect(historyRangeFor(400)).toBe('2y')
    expect(historyRangeFor(5000)).toBe('10y')
  })
})

describe('crypto store: report and warnings', () => {
  it('builds the tax report of a year from the saved lots', async () => {
    const { crypto } = setup()
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })
    await crypto.syncAll(
      fakeFetch({
        coinbase: {
          accounts: ['a'],
          records: {
            a: [
              coinbaseRecord('1', 'buy', 'BTC', '1', '20000.00', '2024-03-01T12:00:00Z'),
              coinbaseRecord('2', 'sell', 'BTC', '-1', '-30000.00', '2024-04-01T12:00:00Z'),
              coinbaseRecord('3', 'staking_reward', 'ETH', '1', '2000.00', '2024-05-01T12:00:00Z'),
            ],
          },
        },
      }),
    )

    expect(crypto.taxYears).toEqual([2024])
    const report = crypto.reportFor(2024)!
    expect(report.total).toEqual({ proceeds: 30000, costBasis: 20000, gainLoss: 10000 })
    expect(report.incomeTotal).toBe(2000)
    expect(crypto.reportFor(2019)!.sold).toEqual([])
  })

  it('lists a sale that had no tax lot as a warning', async () => {
    const { crypto } = setup()
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })

    await crypto.syncAll(
      fakeFetch({ coinbase: { accounts: ['a'], records: { a: [coinbaseRecord('1', 'sell', 'BTC', '-1', '-30000.00', '2024-04-01T12:00:00Z')] } } }),
    )

    expect(crypto.warnings).toHaveLength(1)
    expect(crypto.warnings[0]!.kind).toBe('missing-lots')
  })
})
