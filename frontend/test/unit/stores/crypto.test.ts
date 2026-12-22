import { generateKeyPairSync } from 'node:crypto'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useCryptoStore, historyRangeFor } from '~/stores/crypto.store'
import { useVaultStore } from '~/stores/vault.store'
import { AssetKind, AssetType, ImportSource, TransactionType } from '~/types/enums'
import { VaultStatus } from '~/types/vault'
import { COINBASE_RULES_VERSION } from '~/utils/cryptoTransactions'
import type { CoinbaseTransactionRecord, EtherscanNormalTx, EtherscanTokenTx } from '~/utils/cryptoTransactions'
import { addDays, todayISO } from '~/utils/netWorth'
import { recalculateDerivedDataFromTransactions } from '~/utils/ledger'
import { cryptoAccount, cryptoPayload } from '../../helpers/crypto'
import { buy, stockAccount, stockPayload } from '../../helpers/stock'

// A throwaway key made for each run. Nothing here is a real key.
const PRIVATE_KEY = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'sec1', format: 'pem' }) as string
const ADDRESS = `0x${'a'.repeat(40)}`
const OTHER = `0x${'b'.repeat(40)}`

type WorkerGlobal = typeof globalThis & { __FOLIO_WORKER_URL__?: string }

function coinbaseRecord(id: string, type: string, coin: string, amount: string, usd: string, createdAt: string): CoinbaseTransactionRecord {
  return { id, type, status: 'completed', amount: { amount, currency: coin }, native_amount: { amount: usd, currency: 'USD' }, created_at: createdAt }
}

interface FakeServices {
  coinbase?: {
    accounts: string[]
    records: Record<string, CoinbaseTransactionRecord[]>
    status?: number
    /** Ids of fiat wallets (USD), which the fake lists as `fiat` accounts. */
    fiatAccounts?: string[]
    /** Records of an account in pages, newest first. Replaces `records` for that account. */
    pages?: Record<string, CoinbaseTransactionRecord[][]>
  }
  etherscan?: { normal?: EtherscanNormalTx[]; tokens?: EtherscanTokenTx[] }
  /** Yahoo candles by symbol; a symbol that is missing answers 404. Only the candles inside the requested `range` come back. */
  history?: Record<string, Array<{ date: string; close: number }>>
  /** Answer every history request with this status (for example 429). */
  historyStatus?: number
}

const RANGE_DAYS: Record<string, number> = { '5d': 5, '1mo': 31, '3mo': 93, '6mo': 183, '1y': 365, '2y': 730, '5y': 1825, '10y': 3650 }

function fakeFetch(services: FakeServices, log: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status })

    if (url.endsWith('/api/proxy/coinbase')) {
      const { path, query } = JSON.parse(String(init?.body)) as { path: string; query: Record<string, string> }
      log.push(`coinbase ${path}${query.starting_after ? ` after ${query.starting_after}` : ''}`)
      const coinbase = services.coinbase
      if (!coinbase) return json({ error: 'no service' }, 500)
      if (coinbase.status && coinbase.status !== 200) return json({ errors: [{ message: 'Unauthorized' }] }, coinbase.status)
      if (path === '/v2/accounts') {
        const coinAccounts = coinbase.accounts.map((id) => ({ id, type: 'wallet', currency: { type: 'crypto' } }))
        const fiat = (coinbase.fiatAccounts ?? []).map((id) => ({ id, type: 'fiat', currency: { code: 'USD', type: 'fiat' } }))
        return json({ data: [...fiat, ...coinAccounts], pagination: {} })
      }
      const accountId = /accounts\/([^/]+)\/transactions/.exec(path)?.[1] ?? ''
      const pages = coinbase.pages?.[accountId]
      if (pages) {
        const index = query.starting_after ? pages.findIndex((page) => page[page.length - 1]?.id === query.starting_after) + 1 : 0
        const page = pages[index] ?? []
        const next = index + 1 < pages.length ? page[page.length - 1]?.id : null
        return json({ data: page, pagination: { next_starting_after: next } })
      }
      return json({ data: coinbase.records[accountId] ?? [], pagination: {} })
    }

    if (url.endsWith('/api/proxy/etherscan')) {
      const { action } = JSON.parse(String(init?.body)) as { action: string }
      log.push(`etherscan ${action}`)
      const result = action === 'txlist' ? (services.etherscan?.normal ?? []) : action === 'tokentx' ? (services.etherscan?.tokens ?? []) : []
      return json(result.length > 0 ? { status: '1', message: 'OK', result } : { status: '0', message: 'No transactions found', result: [] })
    }

    if (url.includes('/api/market/history')) {
      const params = new URL(url).searchParams
      const symbol = params.get('symbol') ?? ''
      const range = params.get('range') ?? ''
      log.push(`history ${symbol} ${range}`)
      if (services.historyStatus) return json({ error: 'busy' }, services.historyStatus)
      const candles = services.history?.[symbol]
      if (!candles) return json({ error: 'not found' }, 404)
      const from = addDays(todayISO(), -(RANGE_DAYS[range] ?? 5))
      return json({ symbol, candles: candles.filter((c) => c.date >= from) })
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
    expect(payload.lastSyncedAt).toBe(result!.completedAt)
    expect(vault.isDirty).toBe(true)
  })

  it('puts the commission on saved fills matched by external ID, keeps their ids, and counts them', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })
    const saved = (id: string, externalId: string, type: TransactionType, quantity: number, price: number, date: string) => ({
      id,
      externalId,
      accountId: 'w1',
      type,
      assetType: AssetType.Crypto,
      symbol: 'BTC',
      description: '',
      quantity,
      price,
      date,
      fees: 0,
      importSource: ImportSource.COINBASE_SYNC,
      importedAt: '2024-01-02T00:00:00.000Z',
      notes: null,
      matchedLotIds: [],
      linkId: null,
    })
    vault.mutatePayload((p) => {
      p.transactions.push(
        saved('saved-buy', 'coinbase:fill-buy', TransactionType.Buy, 1, 20000, '2024-03-01T12:00:00'),
        saved('saved-sell', 'coinbase:fill-sell', TransactionType.Sell, 0.5, 40000, '2024-03-02T12:00:00'),
        saved('saved-new', 'coinbase:known-new', TransactionType.Buy, 1, 30000, '2024-03-05T12:00:00'),
      )
      const connection = p.exchangeConnections[0]
      if (connection?.provider === 'coinbase') connection.rulesVersion = 1
    })
    const pages = [
      [coinbaseRecord('known-new', 'buy', 'BTC', '1', '30000.00', '2024-03-05T12:00:00Z')],
      [
        {
          ...coinbaseRecord('fill-sell', 'advanced_trade_fill', 'BTC', '-0.5', '-20000.00', '2024-03-02T12:00:00Z'),
          advanced_trade_fill: { commission: '7.50' },
        },
        {
          ...coinbaseRecord('fill-buy', 'advanced_trade_fill', 'BTC', '1', '20000.00', '2024-03-01T12:00:00Z'),
          advanced_trade_fill: { commission: '10.00' },
        },
      ],
    ]

    const fetchImpl = fakeFetch({ coinbase: { accounts: ['acc-btc'], records: {}, pages: { 'acc-btc': pages } } })
    const result = await crypto.syncAll(fetchImpl)

    expect(result?.connections[0]).toMatchObject({ added: 0, duplicates: 3, updated: 2 })
    expect(vault.payload!.exchangeConnections[0]).toMatchObject({ rulesVersion: COINBASE_RULES_VERSION })
    const txs = vault.payload!.transactions
    expect(txs.find((t) => t.id === 'saved-buy')).toMatchObject({ id: 'saved-buy', fees: 10 })
    expect(txs.find((t) => t.id === 'saved-sell')).toMatchObject({ id: 'saved-sell', fees: 7.5 })
    expect(txs.find((t) => t.id === 'saved-new')).toMatchObject({ id: 'saved-new', fees: 0 })
    expect(txs).toHaveLength(3)
    expect(vault.payload!.closedLots[0]).toMatchObject({ costBasis: 10005, proceeds: 19992.5, realizedGainLoss: 9987.5 })

    const second = await crypto.syncAll(fetchImpl)

    expect(second?.connections[0]).toMatchObject({ added: 0, updated: 0 })
    expect(vault.payload!.transactions.find((t) => t.id === 'saved-buy')!.fees).toBe(10)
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
    expect(vault.payload!.lastSyncedAt).toBeNull()
  })

  it('leaves the summary of the last import alone', async () => {
    const { vault, crypto } = setup()
    const imported = { startedAt: 'a', completedAt: 'b', accountsSynced: 0, transactionsAdded: 7, positionsUpdated: 0, deduplicatedCount: 1, errors: [] }
    vault.payload!.lastSyncSummary = { ...imported }
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })

    await crypto.syncAll(fakeFetch({ coinbase: { accounts: ['acc-btc'], records }, history: {} }))

    expect(vault.payload!.lastSyncSummary).toEqual(imported)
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
    expect(vault.payload!.lastSyncedAt).toBe(result!.completedAt)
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
    // A Yahoo point that is newer than the own trade (2024-01-01) wins, and it is far older than a week.
    vault.payload!.priceHistory['BTC-USD'] = [{ date: '2024-06-01', close: 7000 }]

    expect(crypto.coins).toEqual([])
    await crypto.refreshPrices(fakeFetch({ history: {} }))

    expect(crypto.coins[0]!.price).toMatchObject({ price: 7000, isOld: true, asOf: '2024-06-01', source: 'yahoo' })
    expect(crypto.coins[0]!.marketValue).toBe(14000)
  })

  it('does not fetch a coin whose price is from today', async () => {
    const { vault, crypto } = withBitcoin()
    vault.payload!.priceHistory['BTC-USD'] = [{ date: todayISO(), close: 5 }]
    const log: string[] = []

    await crypto.refreshPrices(fakeFetch({ history: {} }, log))

    expect(log).toEqual([])
  })

  it('changes nothing in a stock account and sets no Sync time', async () => {
    const { vault, crypto } = setup()
    vault.payload = stockPayload([buy(10, 100, '2024-01-05')], { assets: [stockAccount(), cryptoAccount('w1')] })
    recalculateDerivedDataFromTransactions(vault.payload)
    Object.assign(vault.payload.positions[0]!, { currentPrice: 110, marketValue: 1100, dayGainLoss: 15 })
    const stockSide = () => JSON.stringify([vault.payload!.positions, vault.payload!.taxLots, vault.payload!.assets[0]])
    const before = stockSide()

    await crypto.refreshPrices(fakeFetch({ history: {} }))
    crypto.setWorthless('DOGE', true)

    expect(stockSide()).toBe(before)
    expect(vault.payload.lastSyncedAt).toBeNull()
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

describe('crypto store: first Sync reaches back to the oldest record', () => {
  const history = {
    'ETH-USD': [
      { date: '2024-03-09', close: 1900 },
      { date: '2024-03-10', close: 2000 },
      { date: todayISO(), close: 3000 },
    ],
  }

  it('asks Yahoo for history back to the oldest incoming record, not for 5 days', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })
    const log: string[] = []
    const records = { a: [coinbaseRecord('r1', 'staking_reward', 'ETH', '0.001', '0.00', '2024-03-10T12:00:00Z')] }

    await crypto.syncAll(fakeFetch({ coinbase: { accounts: ['a'], records }, history }, log))

    const ranges = log.filter((l) => l.startsWith('history ETH-USD')).map((l) => l.split(' ')[2])
    expect(ranges.length).toBeGreaterThan(0)
    expect(ranges).not.toContain('5d')
    expect(vault.payload!.transactions[0]!.price).toBe(2000)
  })

  it('fetches older history for a coin whose saved prices only start today', async () => {
    const { vault, crypto } = setup()
    vault.payload!.priceHistory['ETH-USD'] = [{ date: todayISO(), close: 3000 }]
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })
    const log: string[] = []
    const records = { a: [coinbaseRecord('r1', 'staking_reward', 'ETH', '0.001', '0.00', '2024-03-10T12:00:00Z')] }

    await crypto.syncAll(fakeFetch({ coinbase: { accounts: ['a'], records }, history }, log))

    expect(log.some((l) => l.startsWith('history ETH-USD') && !l.endsWith(' 5d') && !l.endsWith(' 1mo'))).toBe(true)
    expect(vault.payload!.transactions[0]!.price).toBe(2000)
    expect(vault.payload!.priceHistory['ETH-USD']![0]!.date).toBe('2024-03-09')
  })

  it('prices the records of a first Etherscan Sync from the history of the day', async () => {
    const { vault, crypto } = setup()
    crypto.addEtherscanConnection({ accountId: 'w2', apiKey: 'madeupkey', address: ADDRESS })
    const tx: EtherscanNormalTx = {
      hash: '0xh1',
      from: OTHER,
      to: ADDRESS,
      value: '1000000000000000000',
      isError: '0',
      gasUsed: '0',
      gasPrice: '0',
      timeStamp: '1710072000',
      blockNumber: '19400000',
    }

    const result = await crypto.syncAll(fakeFetch({ etherscan: { normal: [tx] }, history }))

    expect(result?.connections[0]).toMatchObject({ withoutPrice: 0 })
    expect(vault.payload!.transactions[0]!.price).toBe(2000)
  })
})

describe('crypto store: price errors are not "unlisted"', () => {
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
      quantity: 1,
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

  it('reports a rate limit as a failure to read, not as a coin Yahoo does not list', async () => {
    const { crypto } = withBitcoin()

    const unlisted = await crypto.refreshPrices(fakeFetch({ historyStatus: 429 }))

    expect(unlisted).toEqual([])
    expect(crypto.lastError).toContain('Could not read the price of BTC')
    expect(crypto.priceState).toBe('error')
  })

  it('still lists a coin that Yahoo answers 404 for as unlisted', async () => {
    const { crypto } = withBitcoin()

    expect(await crypto.refreshPrices(fakeFetch({ history: {} }))).toEqual(['BTC'])
    expect(crypto.lastError).toBeNull()
  })

  it('names the coins whose price failed in the Sync result', async () => {
    const { crypto } = setup()
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })
    const records = { a: [coinbaseRecord('r1', 'buy', 'BTC', '1', '100.00', '2024-03-01T12:00:00Z')] }

    const result = await crypto.syncAll(fakeFetch({ coinbase: { accounts: ['a'], records }, historyStatus: 503 }))

    expect(result?.priceFailedCoins).toEqual(['BTC'])
    expect(result?.unlistedCoins).toEqual([])
  })

  it('prices a record that was saved with no price when a later Sync can read the prices', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })
    const records = { a: [coinbaseRecord('r1', 'staking_reward', 'ETH', '0.001', '0.00', '2024-03-10T12:00:00Z')] }
    const history = {
      'ETH-USD': [
        { date: '2024-03-09', close: 1900 },
        { date: '2024-03-10', close: 2000 },
      ],
    }

    await crypto.syncAll(fakeFetch({ coinbase: { accounts: ['a'], records }, historyStatus: 429 }))
    expect(vault.payload!.transactions[0]!.price).toBe(0)
    expect(vault.payload!.dividends[0]!.amount).toBe(0)

    const second = await crypto.syncAll(fakeFetch({ coinbase: { accounts: ['a'], records }, history }))

    expect(second?.connections[0]).toMatchObject({ added: 0 })
    expect(vault.payload!.transactions).toHaveLength(1)
    expect(vault.payload!.transactions[0]!.price).toBe(2000)
    expect(vault.payload!.dividends[0]!.amount).toBeCloseTo(2, 6)
  })

  it('prices such a record from a price refresh too', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })
    const records = { a: [coinbaseRecord('r1', 'staking_reward', 'ETH', '0.001', '0.00', '2024-03-10T12:00:00Z')] }
    const history = {
      'ETH-USD': [
        { date: '2024-03-09', close: 1900 },
        { date: '2024-03-10', close: 2000 },
      ],
    }
    await crypto.syncAll(fakeFetch({ coinbase: { accounts: ['a'], records }, historyStatus: 503 }))

    await crypto.refreshPrices(fakeFetch({ history }))

    expect(vault.payload!.transactions[0]!.price).toBe(2000)
  })
})

describe('crypto store: start date, fiat wallets and look-alike tokens', () => {
  it('ignores records before the start date of the connection', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY, startDate: '2024-04-01' })
    const records = {
      a: [coinbaseRecord('r2', 'buy', 'BTC', '1', '200.00', '2024-04-02T12:00:00Z'), coinbaseRecord('r1', 'buy', 'BTC', '1', '100.00', '2024-03-02T12:00:00Z')],
    }

    const result = await crypto.syncAll(fakeFetch({ coinbase: { accounts: ['a'], records } }))

    expect(result?.connections[0]).toMatchObject({ added: 1, skipped: { 'before start date': 1 } })
    expect(vault.payload!.transactions.map((t) => t.externalId)).toEqual(['coinbase:r2'])
    expect(vault.payload!.exchangeConnections[0]).toMatchObject({ startDate: '2024-04-01' })
  })

  it('refuses a start date that is not a date', () => {
    const { crypto } = setup()

    expect(() => crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'k', privateKey: 'p', startDate: 'soon' })).toThrow('YYYY-MM-DD')
    expect(() => crypto.addEtherscanConnection({ accountId: 'w1', apiKey: 'k', address: ADDRESS, startDate: '01/02/2024' })).toThrow('YYYY-MM-DD')
  })

  it('never turns the USD wallet into a coin', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })
    const records = {
      usd: [
        coinbaseRecord('u1', 'buy', 'USD', '-100', '-100.00', '2024-03-01T12:00:00Z'),
        coinbaseRecord('u2', 'fiat_deposit', 'USD', '100', '100.00', '2024-02-28T12:00:00Z'),
      ],
      btc: [coinbaseRecord('b1', 'buy', 'BTC', '1', '100.00', '2024-03-01T12:00:00Z')],
    }

    await crypto.syncAll(fakeFetch({ coinbase: { accounts: ['btc'], fiatAccounts: ['usd'], records } }))

    expect(vault.payload!.transactions.map((t) => t.symbol)).toEqual(['BTC'])
    expect(vault.payload!.closedLots).toEqual([])
    expect(crypto.warnings).toEqual([])
  })

  it('leaves out a token that copies the name of a real coin', async () => {
    const { vault, crypto } = setup()
    crypto.addEtherscanConnection({ accountId: 'w2', apiKey: 'madeupkey', address: ADDRESS })
    const fake: EtherscanTokenTx = {
      hash: '0xt1',
      from: OTHER,
      to: ADDRESS,
      value: '5000000',
      tokenSymbol: 'USDC',
      tokenDecimal: '6',
      contractAddress: `0x${'f'.repeat(40)}`,
      timeStamp: '1710072000',
      blockNumber: '19400001',
    }

    const result = await crypto.syncAll(fakeFetch({ etherscan: { tokens: [fake] } }))

    expect(result?.connections[0]).toMatchObject({ added: 0, skipped: { 'lookalike token': 1 } })
    expect(vault.payload!.transactions).toEqual([])
  })
})

describe('crypto store: transfer pairs and unlinking', () => {
  const etherscanTx: EtherscanNormalTx = {
    hash: '0xh1',
    from: OTHER,
    to: ADDRESS,
    value: '1000000000000000000',
    isError: '0',
    gasUsed: '0',
    gasPrice: '0',
    timeStamp: '1710072000',
    blockNumber: '19400000',
  }
  const history = {
    'ETH-USD': [
      { date: '2024-03-09', close: 1900 },
      { date: '2024-03-10', close: 2000 },
    ],
  }
  const records = {
    'acc-eth': [
      coinbaseRecord('cb-9', 'send', 'ETH', '-1', '-1990.00', '2024-03-10T11:50:00Z'),
      coinbaseRecord('cb-8', 'buy', 'ETH', '2', '3000.00', '2024-03-01T12:00:00Z'),
    ],
  }

  async function paired() {
    const ctx = setup()
    ctx.crypto.addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })
    ctx.crypto.addEtherscanConnection({ accountId: 'w2', apiKey: 'madeupkey', address: ADDRESS })
    const fetchImpl = fakeFetch({ coinbase: { accounts: ['acc-eth'], records }, etherscan: { normal: [etherscanTx] }, history })
    await ctx.crypto.syncAll(fetchImpl)
    return { ...ctx, fetchImpl }
  }

  it('lists a matched transfer with the names of both wallets', async () => {
    const { crypto } = await paired()

    expect(crypto.transferPairs).toHaveLength(1)
    expect(crypto.transferPairs[0]).toMatchObject({ symbol: 'ETH', quantity: 1, fromName: 'Sample exchange', toName: 'Sample wallet' })
  })

  it('unlinks a pair: the coins that left go with no gain and the coins that arrived count as a purchase', async () => {
    const { vault, crypto } = await paired()

    crypto.unlinkTransfer(crypto.transferPairs[0]!.linkId)

    expect(crypto.transferPairs).toEqual([])
    const payload = vault.payload!
    expect(payload.closedLots).toEqual([])
    expect(payload.positions.find((p) => p.accountId === 'w1')).toMatchObject({ quantity: 1, avgCost: 1500 })
    expect(payload.positions.find((p) => p.accountId === 'w2')).toMatchObject({ quantity: 1, avgCost: 2000 })
  })

  it('does not pair the two legs again at the next Sync', async () => {
    const { vault, crypto, fetchImpl } = await paired()
    crypto.unlinkTransfer(crypto.transferPairs[0]!.linkId)

    const second = await crypto.syncAll(fetchImpl)

    expect(second?.transfersLinked).toBe(0)
    expect(crypto.transferPairs).toEqual([])
    expect(vault.payload!.positions.find((p) => p.accountId === 'w2')).toMatchObject({ avgCost: 2000 })
  })
})

describe('crypto store: Coinbase tx, transfer and asset_migration records', () => {
  const KEY = { accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY }
  const withParty = (record: CoinbaseTransactionRecord, side: 'from' | 'to', id: string): CoinbaseTransactionRecord => ({
    ...record,
    [side]: { id, resource: 'account' },
  })

  function services(): FakeServices {
    return {
      coinbase: {
        accounts: ['acc-matic', 'acc-pol', 'acc-btc', 'acc-btc-vault'],
        records: {
          'acc-matic': [
            coinbaseRecord('mig-out', 'asset_migration', 'MATIC', '-100', '-40.00', '2025-10-15T14:00:00Z'),
            coinbaseRecord('buy-matic', 'buy', 'MATIC', '100', '50.00', '2024-01-10T12:00:00Z'),
          ],
          'acc-pol': [coinbaseRecord('mig-in', 'asset_migration', 'POL', '100', '40.00', '2025-10-15T14:00:02Z')],
          'acc-btc': [
            withParty(coinbaseRecord('own-out', 'transfer', 'BTC', '-0.5', '-15000.00', '2024-03-02T12:00:00Z'), 'to', 'acc-btc-vault'),
            coinbaseRecord('mystery', 'tx', 'BTC', '0.01', '300.00', '2024-03-05T12:00:00Z'),
            coinbaseRecord('buy-btc', 'buy', 'BTC', '1', '20000.00', '2024-03-01T12:00:00Z'),
          ],
          'acc-btc-vault': [withParty(coinbaseRecord('own-in', 'transfer', 'BTC', '0.5', '15000.00', '2024-03-02T12:00:00Z'), 'from', 'acc-btc')],
        },
      },
      history: { 'BTC-USD': [{ date: '2024-03-05', close: 31000 }] },
    }
  }

  it('saves a tx as a transfer to check, drops a move between own accounts, and carries MATIC lots to POL', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection(KEY)

    const result = await crypto.syncAll(fakeFetch(services()))

    expect(result?.connections[0]).toMatchObject({ added: 5, uncategorized: 1, error: null })
    expect(result?.connections[0]!.skipped).toEqual({ 'transfer between own Coinbase accounts': 2 })
    const payload = vault.payload!
    expect(payload.positions.map((p) => [p.symbol, p.quantity, p.avgCost]).sort()).toEqual([
      ['BTC', 1.01, 20099.009901],
      ['POL', 100, 0.5],
    ])
    expect(payload.closedLots).toEqual([])
    expect(crypto.uncategorizedRecords.map((r) => [r.externalId, r.type])).toEqual([['coinbase:mystery', TransactionType.TRANSFER_IN]])
    expect(crypto.transferPairs).toEqual([expect.objectContaining({ symbol: 'MATIC', toSymbol: 'POL', quantity: 100 })])
  })

  it('lets the user make an uncategorized record income, priced from Yahoo', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection(KEY)
    await crypto.syncAll(fakeFetch(services()))
    const mystery = crypto.uncategorizedRecords[0]!

    crypto.categorizeRecord(mystery.id, TransactionType.Staking)

    const tx = vault.payload!.transactions.find((t) => t.id === mystery.id)!
    expect(tx).toMatchObject({ type: TransactionType.Staking, uncategorized: false, price: 31000 })
    expect(crypto.uncategorizedRecords).toEqual([])
    expect(vault.payload!.dividends.map((d) => [d.incomeType, d.amount])).toEqual([[TransactionType.Staking, 310]])
  })

  it('keeps a record as a transfer when the user says so, and refuses income for coins that left', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection(KEY)
    const extra = services()
    extra.coinbase!.records['acc-btc']!.unshift(coinbaseRecord('gone', 'tx', 'BTC', '-0.001', '-30.00', '2024-03-06T12:00:00Z'))
    await crypto.syncAll(fakeFetch(extra))
    const [incoming, outgoing] = [...crypto.uncategorizedRecords].sort((a, b) => a.date.localeCompare(b.date))

    expect(() => crypto.categorizeRecord(outgoing!.id, TransactionType.Earn)).toThrow('coins that arrived')
    crypto.categorizeRecord(incoming!.id, 'transfer')

    expect(vault.payload!.transactions.find((t) => t.id === incoming!.id)).toMatchObject({ type: TransactionType.TRANSFER_IN, uncategorized: false })
    expect(crypto.uncategorizedRecords.map((r) => r.id)).toEqual([outgoing!.id])
  })

  it('lets the user change a checked record again, back to a transfer too', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection(KEY)
    await crypto.syncAll(fakeFetch(services()))
    const mystery = crypto.uncategorizedRecords[0]!
    crypto.categorizeRecord(mystery.id, TransactionType.Staking)
    expect(crypto.checkedRecords.map((r) => [r.id, r.category])).toEqual([[mystery.id, TransactionType.Staking]])

    crypto.categorizeRecord(mystery.id, TransactionType.Earn)
    expect(vault.payload!.dividends.map((d) => d.incomeType)).toEqual([TransactionType.Earn])

    crypto.categorizeRecord(mystery.id, 'transfer')
    expect(vault.payload!.transactions.find((t) => t.id === mystery.id)).toMatchObject({ type: TransactionType.TRANSFER_IN, uncategorized: false })
    expect(vault.payload!.dividends).toEqual([])
    expect(crypto.checkedRecords.map((r) => [r.id, r.category, r.type])).toEqual([[mystery.id, 'transfer', TransactionType.TRANSFER_IN]])
    expect(crypto.uncategorizedRecords).toEqual([])
  })

  it('refuses a record that Sync did not mark uncategorized', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection(KEY)
    await crypto.syncAll(fakeFetch(services()))
    const other = vault.payload!.transactions.find((t) => t.uncategorized === undefined)!

    expect(() => crypto.categorizeRecord(other.id, 'transfer')).toThrow('Record not found.')
  })

  it('unlinks the other leg when a linked record becomes income', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection(KEY)
    await crypto.syncAll(fakeFetch(services()))
    const mystery = crypto.uncategorizedRecords[0]!
    vault.mutatePayload((p) => {
      const tx = p.transactions.find((t) => t.id === mystery.id)!
      tx.linkId = 'transfer-x'
      p.transactions.push({ ...tx, id: 'partner', externalId: null, type: TransactionType.TRANSFER_OUT, accountId: 'w2', uncategorized: false })
    })

    crypto.categorizeRecord(mystery.id, TransactionType.Mining)

    expect(vault.payload!.transactions.find((t) => t.id === mystery.id)!.linkId).toBe(`unlinked:${mystery.id}`)
    expect(vault.payload!.transactions.find((t) => t.id === 'partner')!.linkId).toBe('unlinked:partner')
  })

  it('keeps a link undone for income undone, so a later Sync does not pair the record again', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection(KEY)
    await crypto.syncAll(fakeFetch(services()))
    const mystery = crypto.uncategorizedRecords[0]!
    vault.mutatePayload((p) => {
      const tx = p.transactions.find((t) => t.id === mystery.id)!
      tx.linkId = 'transfer-x'
      p.transactions.push({ ...tx, id: 'partner', externalId: null, type: TransactionType.TRANSFER_OUT, accountId: 'w2', uncategorized: undefined })
    })
    crypto.categorizeRecord(mystery.id, TransactionType.Staking)
    crypto.categorizeRecord(mystery.id, 'transfer')
    vault.mutatePayload((p) => {
      const tx = p.transactions.find((t) => t.id === mystery.id)!
      p.transactions.push({
        ...tx,
        id: 'free-out',
        externalId: null,
        type: TransactionType.TRANSFER_OUT,
        accountId: 'w2',
        linkId: null,
        uncategorized: undefined,
      })
    })

    await crypto.syncAll(fakeFetch(services()))

    expect(vault.payload!.transactions.find((t) => t.id === mystery.id)!.linkId).toBe(`unlinked:${mystery.id}`)
    expect(vault.payload!.transactions.find((t) => t.id === 'free-out')!.linkId).toBeNull()
  })

  it('links a migration leg saved at an earlier Sync when its partner arrives later', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection(KEY)
    const first = services()
    const pendingIn = { ...first.coinbase!.records['acc-pol']![0]!, status: 'pending' }
    first.coinbase!.records['acc-pol'] = [pendingIn]
    await crypto.syncAll(fakeFetch(first))
    expect(vault.payload!.positions.find((p) => p.symbol === 'MATIC')).toBeUndefined()

    await crypto.syncAll(fakeFetch(services()))

    const legs = vault.payload!.transactions.filter((t) => t.externalId === 'coinbase:mig-out' || t.externalId === 'coinbase:mig-in')
    expect(legs.map((t) => t.linkId)).toEqual(['coinbase-migration:mig-out', 'coinbase-migration:mig-out'])
    expect(vault.payload!.positions.find((p) => p.symbol === 'POL')).toMatchObject({ quantity: 100, avgCost: 0.5 })
  })

  it('reads every page once with the new rules, then stops at known pages again', async () => {
    const { vault, crypto } = setup()
    crypto.addCoinbaseConnection(KEY)
    const old = [coinbaseRecord('old-buy', 'buy', 'BTC', '1', '20000.00', '2024-01-01T12:00:00Z')]
    const older = [coinbaseRecord('old-tx', 'tx', 'BTC', '0.1', '2000.00', '2023-12-01T12:00:00Z')]
    vault.mutatePayload((p) => {
      p.transactions.push({
        id: 'loaded',
        externalId: 'coinbase:old-buy',
        accountId: 'w1',
        type: TransactionType.Buy,
        assetType: AssetType.Crypto,
        symbol: 'BTC',
        description: '',
        quantity: 1,
        price: 20000,
        date: '2024-01-01T12:00:00',
        fees: 0,
        importSource: ImportSource.COINBASE_SYNC,
        importedAt: '2024-01-02T00:00:00.000Z',
        notes: null,
        matchedLotIds: [],
        linkId: null,
      })
    })
    const fake = { coinbase: { accounts: ['acc-btc'], records: {}, pages: { 'acc-btc': [old, older] } } }
    const log: string[] = []

    const first = await crypto.syncAll(fakeFetch(fake, log))

    expect(first?.connections[0]).toMatchObject({ added: 1, uncategorized: 1 })
    expect(log.filter((l) => l.includes('/transactions'))).toHaveLength(2)
    expect(vault.payload!.exchangeConnections[0]).toMatchObject({ rulesVersion: expect.any(Number) })

    const log2: string[] = []
    await crypto.syncAll(fakeFetch(fake, log2))
    expect(log2.filter((l) => l.includes('/transactions'))).toHaveLength(1)
  })
})
