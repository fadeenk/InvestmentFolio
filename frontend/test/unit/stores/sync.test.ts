import { generateKeyPairSync } from 'node:crypto'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCryptoStore } from '~/stores/crypto.store'
import { useDataStore } from '~/stores/data.store'
import { useNetWorthStore } from '~/stores/netWorth.store'
import { useSyncStore } from '~/stores/sync.store'
import type { SyncOptions } from '~/stores/sync.store'
import { useVaultStore } from '~/stores/vault.store'
import { AssetKind, AssetType, Metal, TransactionType, WeightUnit } from '~/types/enums'
import { VaultStatus } from '~/types/vault'
import type { Account, Transaction, VaultPayload } from '~/types/vault'
import { recalculateDerivedDataFromTransactions } from '~/utils/ledger'
import * as letPage from '~/utils/letPageAnswer'
import { addDays, todayISO } from '~/utils/netWorth'
import { profile } from '../../helpers/allocation'
import { coinbaseRecord } from '../../helpers/coinbase'
import { BUY, cryptoAccount, cryptoTx } from '../../helpers/crypto'
import { billBuy, billMatured, buy, deposit, sell, stockAccount, stockPayload } from '../../helpers/stock'
import { WORKER_URL, fakeWorker, setWorkerUrl } from '../../helpers/worker'
import type { FakeServices } from '../../helpers/worker'

// A throwaway key made for each run. Nothing here is a real key.
const PRIVATE_KEY = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'sec1', format: 'pem' }) as string
const TODAY = todayISO()
const YESTERDAY = addDays(TODAY, -1)
const FAST: SyncOptions = { delayMs: 0, retryDelayMs: 0 }

/** Daily closes of the last `days` days. */
function closes(close: number, days = 40): Array<{ date: string; close: number }> {
  return Array.from({ length: days + 1 }, (_, i) => ({ date: addDays(TODAY, i - days), close }))
}

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

function open(transactions: Transaction[] = [buy(10, 100, YESTERDAY)], overrides: Partial<VaultPayload> = {}) {
  setActivePinia(createPinia())
  const vault = useVaultStore()
  const payload = stockPayload(transactions, { assets: [stockAccount(), cryptoAccount('w1', 'Sample exchange')], ...overrides })
  recalculateDerivedDataFromTransactions(payload)
  vault.payload = payload
  vault.status = VaultStatus.UNLOCKED
  const sync = useSyncStore()
  const log: string[] = []
  const run = (services: FakeServices, how: 'start' | 'startIfDue' | 'retryFailed' | 'readAllFundData' = 'start') =>
    sync[how]({ ...FAST, fetchImpl: fakeWorker(services, log) })
  return { vault, sync, log, run }
}

function addCoinbase(): string {
  return useCryptoStore().addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/k', privateKey: PRIVATE_KEY })
}

const stockAccountOf = (p: VaultPayload) => p.assets.find((a) => a.id === 'acc1') as Account

const FUND = { profiles: [profile({ symbol: 'ABCD' })] }
const STOCK: FakeServices = { history: { ABCD: closes(110) }, price: { ABCD: 112 }, fund: FUND }

beforeEach(() => setWorkerUrl(WORKER_URL))
afterEach(() => {
  setWorkerUrl(null)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('when a Sync starts', () => {
  it('starts on open when no full Sync is known', async () => {
    const { log, run } = open()
    await run(STOCK, 'startIfDue')
    expect(log).toContain('history ABCD 1mo')
  })

  it.each([
    [14, false],
    [16, true],
    [-5, true],
  ])('with a last full Sync %i minutes ago, starting is %s', async (minutes, starts) => {
    const { sync, log, run } = open(undefined, { lastFullSyncAt: minutesAgo(minutes) })
    await run(STOCK, 'startIfDue')
    expect(log.length > 0).toBe(starts)
    expect(sync.view).toBe('fresh')
  })

  it('does not start when the switch is off, but the button starts it', async () => {
    const { sync, log, run } = open(undefined, { syncOnOpen: false, lastFullSyncAt: minutesAgo(60) })
    await run(STOCK, 'startIfDue')
    expect(log).toEqual([])
    expect(sync.view).toBe('saved')
    await run(STOCK)
    expect(log.length).toBeGreaterThan(0)
  })

  it('does not start offline, and starts when the device comes back online', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    const { sync, log, run } = open()
    await run(STOCK, 'startIfDue')
    expect(log).toEqual([])
    expect(sync.view).toBe('offline')

    vi.stubGlobal('fetch', fakeWorker(STOCK, log))
    window.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(sync.view).toBe('fresh'))
    expect(log).toContain('history ABCD 1mo')
  })

  it('runs once when it is started twice', async () => {
    const { log, run } = open()
    await Promise.all([run(STOCK), run(STOCK)])
    expect(log.filter((line) => line.startsWith('history'))).toHaveLength(1)
  })

  it('does nothing when the file is locked', async () => {
    const { vault, sync, log, run } = open()
    vault.lockVault()
    await run(STOCK)
    expect(log).toEqual([])
    expect(sync.view).toBe('never')
  })
})

describe('what a Sync reads', () => {
  it('asks Coinbase, stocks, coins, metals and fund data before any of them answers', async () => {
    const { sync } = open([buy(10, 100, YESTERDAY), cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 100, date: YESTERDAY })])
    addCoinbase()
    useNetWorthStore().addAsset({
      kind: AssetKind.PreciousMetals,
      displayName: 'Sample gold',
      metal: { metal: Metal.Gold, weight: 1, unit: WeightUnit.TroyOunce, purityPct: 100 },
    })
    const log: string[] = []
    const answer = fakeWorker({}, log)
    const silent = ((input: RequestInfo | URL, init?: RequestInit) => {
      void answer(input, init)
      return new Promise<Response>(() => {})
    }) as typeof fetch
    void sync.start({ ...FAST, fetchImpl: silent })

    await vi.waitFor(() =>
      expect(log.map((line) => line.split(' ').slice(0, 2).join(' ')).sort()).toEqual([
        'coinbase /v2/accounts',
        'fund ABCD',
        'history ABCD',
        'history BTC-USD',
        'history GC=F',
      ]),
    )
    expect(sync.view).toBe('updating')
    expect(sync.sources.map((source) => source.shortLabel).sort()).toEqual(['Coinbase', 'coins', 'fund data', 'metals', 'stocks'])
    sync.reset()
  })

  it('reads the price of a coin that first appears in a new record', async () => {
    const { vault, log, run } = open([])
    addCoinbase()
    const day = addDays(TODAY, -200)
    const record = coinbaseRecord({ id: 'r1', type: 'staking_reward', created_at: `${day}T12:00:00Z` }, 'ETH', '2', '0.00')
    await run({ coinbase: { accounts: ['a'], records: { a: [record] } }, history: { 'ETH-USD': closes(3000, 250) } })

    expect(log).toContain('history ETH-USD 1y')
    expect(vault.payload!.transactions[0]).toMatchObject({ symbol: 'ETH', price: 3000 })
    expect(vault.payload!.positions[0]).toMatchObject({ symbol: 'ETH', currentPrice: 3000, marketValue: 6000 })
  })

  it('reads older prices of a held coin that a new record needs, without mixing up the two reads', async () => {
    const { vault, sync, run } = open([cryptoTx({ accountId: 'w1', type: BUY, symbol: 'ETH', quantity: 1, price: 3000, date: YESTERDAY })])
    addCoinbase()
    const record = coinbaseRecord({ id: 'r1', type: 'staking_reward', created_at: `${addDays(TODAY, -200)}T12:00:00Z` }, 'ETH', '2', '0.00')
    await run({ coinbase: { accounts: ['a'], records: { a: [record] } }, history: { 'ETH-USD': closes(3000, 250) } })

    expect(vault.payload!.priceHistory['ETH-USD']![0]!.date <= addDays(TODAY, -200)).toBe(true)
    expect(sync.sources.find((source) => source.id === 'coins')).toMatchObject({ read: 1, failed: [] })
  })

  it('asks only once for the days of a coin before the first close of Yahoo, and saves that', async () => {
    const bought = addDays(TODAY, -400)
    const { vault, log, run } = open([cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 100, date: `${bought}T12:00:00` })])
    const services = { history: { 'BTC-USD': closes(120) } }
    await run(services)
    expect(log).toEqual(['history BTC-USD 2y'])
    expect(vault.payload!.priceHistory['BTC-USD']![0]!.date).toBe(addDays(TODAY, -40))
    expect(vault.payload!.priceGaps).toEqual({ 'BTC-USD': { from: bought, askedOn: TODAY } })
    expect(vault.isDirty).toBe(true)

    log.length = 0
    vault.isDirty = false
    await run(services)
    expect(log).toEqual(['history BTC-USD 1mo'])
    expect(vault.isDirty).toBe(false)
  })

  it('saves a hole once, also when a record with a day in the future keeps it open', async () => {
    const { vault, run } = open([buy(10, 100, YESTERDAY), sell(10, 120, addDays(TODAY, 20))])
    await run(STOCK)
    expect(vault.payload!.priceGaps).toEqual({ ABCD: { from: TODAY, askedOn: TODAY } })
    vault.isDirty = false
    await run(STOCK)
    expect(vault.isDirty).toBe(false)
  })

  it('names a held coin that Yahoo does not list in each Sync', async () => {
    const { vault, sync, run } = open([cryptoTx({ accountId: 'w1', type: BUY, symbol: 'NOPE', quantity: 1, price: 100, date: YESTERDAY })])
    for (let i = 0; i < 2; i++) {
      await run({ history: {} })
      expect(sync.sources.find((source) => source.id === 'coins')).toMatchObject({ state: 'done', unlisted: ['NOPE'] })
    }
    expect(vault.payload!.priceGaps).toBeUndefined()
  })

  it('reads the price of a holding that the user adds during the reads', async () => {
    const { vault, sync } = open()
    const answer = fakeWorker({ history: { ABCD: closes(110), WXYZ: closes(50) }, fund: FUND })
    let isAdded = false
    await sync.start({
      ...FAST,
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (!isAdded) {
          isAdded = true
          useDataStore().addManual({
            ...{ accountId: 'acc1', type: TransactionType.Buy, assetType: AssetType.Stock, symbol: 'WXYZ', description: '', fees: 0, notes: null },
            quantity: 2,
            price: 40,
            date: YESTERDAY,
          })
        }
        return answer(input, init)
      }) as typeof fetch,
    })
    expect(vault.payload!.positions.map((p) => [p.symbol, p.currentPrice])).toEqual([
      ['ABCD', 110],
      ['WXYZ', 50],
    ])
  })

  it('reads fund data when it is missing or older than 30 days, and all of it on request', async () => {
    const { vault, log, run } = open()
    const funds = () => log.filter((line) => line.startsWith('fund'))
    await run(STOCK)
    expect(funds()).toHaveLength(1)
    await run(STOCK)
    expect(funds()).toHaveLength(1)
    vault.payload!.fundData.ABCD!.fetchedAt = '2026-01-01T00:00:00.000Z'
    await run(STOCK)
    expect(funds()).toHaveLength(2)

    log.length = 0
    await run(STOCK, 'readAllFundData')
    expect(log).toEqual(['fund ABCD'])
  })

  it('does not ask again for fund data that Yahoo does not list, except on request', async () => {
    const { sync, log, run } = open()
    const services = { ...STOCK, fund: {} }
    await run(services)
    await run(services)
    expect(log.filter((line) => line.startsWith('fund'))).toHaveLength(1)
    expect(sync.view).toBe('fresh')
    expect(sync.sources.find((source) => source.id === 'funds')).toMatchObject({ state: 'done', unlisted: ['ABCD'] })
    await run(services, 'readAllFundData')
    expect(log.filter((line) => line.startsWith('fund'))).toHaveLength(2)
  })

  it('says when there is nothing to read, and leaves the next open free to Sync', async () => {
    const { vault, sync, run } = open([], { assets: [] })
    await run({})
    expect(sync.view).toBe('empty')
    expect(vault.payload!.lastFullSyncAt).toBeUndefined()
    expect(vault.isDirty).toBe(false)
  })
})

describe('a source that fails', () => {
  const RECORDS = { a: [coinbaseRecord({ id: 'r1', type: 'buy', created_at: `${YESTERDAY}T12:00:00Z` }, 'BTC', '1', '100.00')] }
  const ALL: FakeServices = { ...STOCK, history: { ABCD: closes(110), 'BTC-USD': closes(120) }, coinbase: { accounts: ['a'], records: RECORDS } }

  it('is named, and the others are saved', async () => {
    const { vault, sync, run } = open()
    addCoinbase()
    await run({ ...ALL, coinbase: undefined })

    expect(sync.view).toBe('failed')
    expect(sync.failedSources.map((source) => source.label)).toEqual(['Coinbase'])
    expect(sync.failedSources[0]!.error).toContain('500')
    expect(vault.payload!.positions[0]).toMatchObject({ currentPrice: 112 })
    expect(vault.payload!.lastFullSyncAt).toBeUndefined()
  })

  it('is the only one that "Try again" reads, and the Sync is full after it', async () => {
    const { vault, sync, log, run } = open()
    addCoinbase()
    await run({ ...ALL, coinbase: undefined })
    log.length = 0
    await run(ALL, 'retryFailed')

    expect(log.filter((line) => !line.startsWith('coinbase'))).toEqual(['history BTC-USD 1mo'])
    expect(sync.view).toBe('fresh')
    expect(sync.sources.find((source) => source.label === 'Coinbase')).toMatchObject({ state: 'done', newRecords: 1 })
    expect(sync.sources.find((source) => source.id === 'stocks')).toMatchObject({ state: 'done', read: 1 })
    expect(vault.payload!.transactions.map((t) => t.symbol)).toEqual(['ABCD', 'BTC'])
    expect(isRecent(vault.payload!.lastFullSyncAt)).toBe(true)
  })

  it('names a symbol with no answer, keeps its price, and reads only that symbol again', async () => {
    const { vault, sync, log, run } = open([buy(10, 100, YESTERDAY), buy(1, 5, YESTERDAY, { symbol: 'WXYZ' })])
    const history = { ABCD: closes(110), WXYZ: closes(6) }
    await run({ ...STOCK, history, historyStatus: { WXYZ: 502 } })

    expect(sync.failedSources).toMatchObject([{ id: 'stocks', read: 1, failed: ['WXYZ'] }])
    expect(vault.payload!.positions.map((p) => p.currentPrice)).toEqual([112, 5])
    log.length = 0
    await run({ ...STOCK, history }, 'retryFailed')
    expect(log).toEqual(['history WXYZ 1mo'])
    expect(sync.sources.find((source) => source.id === 'stocks')).toMatchObject({ state: 'done', read: 2, failed: [] })
    expect(vault.payload!.positions.map((p) => p.currentPrice)).toEqual([112, 6])
  })

  it('stays named when "Try again" fails too, and when only fund data is read', async () => {
    const { vault, sync, run } = open()
    addCoinbase()
    await run({ ...ALL, coinbase: undefined })
    await run({ ...ALL, coinbase: undefined }, 'retryFailed')
    expect(sync.failedSources.map((source) => source.label)).toEqual(['Coinbase'])
    await run(ALL, 'readAllFundData')
    expect(sync.failedSources.map((source) => source.label)).toEqual(['Coinbase'])
    expect(vault.payload!.lastFullSyncAt).toBeUndefined()
  })

  it('is gone when the user removed its connection', async () => {
    const { sync, run } = open()
    const id = addCoinbase()
    await run({ ...ALL, coinbase: undefined })
    useCryptoStore().removeConnection(id)
    await run(ALL, 'retryFailed')
    expect(sync.view).toBe('fresh')
    expect(sync.sources.map((source) => source.label)).toEqual(['Stocks and funds', 'Fund data'])
  })

  it('is gone at the end when the user removes its connection during the reads', async () => {
    const { vault, sync, log } = open()
    const id = addCoinbase()
    const answer = fakeWorker({ ...ALL, coinbase: undefined }, log)
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('coinbase') && vault.payload!.exchangeConnections.length > 0) useCryptoStore().removeConnection(id)
      return answer(input, init)
    }) as typeof fetch
    await sync.start({ ...FAST, fetchImpl })

    expect(vault.payload!.exchangeConnections).toEqual([])
    expect(sync.view).toBe('fresh')
    expect(sync.sources.map((source) => source.label)).toEqual(['Stocks and funds', 'Fund data'])
    expect(isRecent(vault.payload!.lastFullSyncAt)).toBe(true)
  })

  it('is not a coin that only a removed connection brought', async () => {
    const { vault, sync, log } = open()
    const id = addCoinbase()
    const answer = fakeWorker({ ...ALL, historyStatus: { 'BTC-USD': 502 } }, log)
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('coinbase') && vault.payload!.exchangeConnections.length > 0) useCryptoStore().removeConnection(id)
      return answer(input, init)
    }) as typeof fetch
    await sync.start({ ...FAST, fetchImpl })

    expect(log.some((line) => line.startsWith('coinbase /v2/accounts/'))).toBe(true)
    expect(log.filter((line) => line.includes('BTC'))).toEqual([])
    expect(sync.view).toBe('fresh')
  })

  it('has only its failed funds read again, not the ones that Yahoo does not list', async () => {
    const { sync, log, run } = open([buy(10, 100, YESTERDAY), buy(1, 5, YESTERDAY, { symbol: 'WXYZ' })])
    const services = { ...STOCK, history: { ABCD: closes(110), WXYZ: closes(6) } }
    await run({ ...services, fund: { failed: ['WXYZ'] } })
    expect(sync.failedSources).toMatchObject([{ id: 'funds', failed: ['WXYZ'], unlisted: ['ABCD'] }])
    log.length = 0
    await run({ ...services, fund: { profiles: [profile({ symbol: 'WXYZ' })] } }, 'retryFailed')
    expect(log).toEqual(['fund WXYZ'])
    expect(sync.view).toBe('fresh')
    expect(sync.sources.find((source) => source.id === 'funds')).toMatchObject({ state: 'done', unlisted: ['ABCD'] })
  })

  it('is not a stock that was sold before Yahoo stopped listing it, and it is not asked for again', async () => {
    const day = (days: number) => addDays(TODAY, -days)
    const { vault, sync, log, run } = open([buy(10, 100, day(90)), sell(10, 120, day(30))], {
      priceHistory: { ABCD: Array.from({ length: 40 }, (_, i) => ({ date: day(90 - i), close: 100 })) },
    })
    await run({ fund: {} })
    expect(log).toEqual(['history ABCD 3mo'])
    expect(sync.view).toBe('fresh')
    expect(sync.sources.find((source) => source.id === 'stocks')).toMatchObject({ state: 'done', failed: [], unlisted: ['ABCD'] })
    expect(isRecent(vault.payload!.lastFullSyncAt)).toBe(true)

    log.length = 0
    await run({ fund: {} })
    expect(log).toEqual([])
  })

  it('changes nothing when no source answers at all', async () => {
    const { vault, sync, run } = open([deposit(2000, YESTERDAY), buy(10, 100, YESTERDAY)])
    const before = JSON.stringify(vault.payload)
    await run({ historyStatus: 500, fund: { status: 500 } })
    expect(sync.failedSources.map((s) => s.id)).toEqual(['stocks', 'funds'])
    expect(JSON.stringify(vault.payload)).toBe(before)
    expect(vault.hasUnsavedChanges).toBe(false)
  })

  it('names every source when the Worker has no address', async () => {
    const { sync, run } = open()
    setWorkerUrl(null)
    await run(STOCK)
    expect(sync.failedSources.map((source) => source.id).sort()).toEqual(['funds', 'stocks'])
  })

  it('names a metal that has no price, because Yahoo lists each metal', async () => {
    const { sync, run } = open([])
    addGold()
    await run({ history: { 'GC=F': [] } })
    expect(sync.failedSources).toMatchObject([{ id: 'metals', failed: ['Gold'] }])
  })

  it('is not a fund that has its price from a bank file, also not for fund data', async () => {
    const { sync, log, run } = open([buy(10, 100, YESTERDAY, { symbol: '12345A678' })], { priceHistory: { '12345A678': [{ date: '2026-06-04', close: 101 }] } })
    await run({ fund: { status: 500 } })
    expect(log).toEqual([])
    expect(sync.failedSources).toEqual([])
    expect(sync.fromFile).toEqual([{ symbol: '12345A678', date: '2026-06-04' }])
  })
})

describe('how a Sync ends', () => {
  it('makes the balance equal the Positions plus cash, with one save for all sources', async () => {
    const { vault, run } = open([deposit(2000, YESTERDAY), buy(10, 100, YESTERDAY)])
    const saveVault = vi.spyOn(vault, 'saveVault').mockResolvedValue()
    vault.fileHandle = {} as FileSystemFileHandle
    addGold()
    await run({ ...STOCK, history: { ABCD: closes(110), 'GC=F': closes(2000) } })

    expect(stockAccountOf(vault.payload!)).toMatchObject({ cashBalance: 1000, currentBalance: 1000 + 10 * 112 })
    expect(useNetWorthStore().netWorth).toBe(2120 + 2000)
    expect(saveVault.mock.calls).toEqual([[{ background: true }]])
  })

  it('saves nothing when nothing changed, and still knows the time', async () => {
    const { vault, sync, run } = open([
      buy(10, 100, YESTERDAY),
      cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 100, date: addDays(TODAY, -20) }),
    ])
    const services: FakeServices = { ...STOCK, history: { ABCD: closes(110), 'BTC-USD': closes(120) } }
    await run(services)
    expect(vault.payload!.assets.find((a) => a.id === 'w1')).toMatchObject({ currentBalance: 120 })
    const saveVault = vi.spyOn(vault, 'saveVault').mockResolvedValue()
    vault.fileHandle = {} as FileSystemFileHandle
    vault.isDirty = false
    vault.payload!.lastFullSyncAt = '2026-01-01T00:00:00.000Z'
    await run(services)

    expect(saveVault).not.toHaveBeenCalled()
    expect(vault.isDirty).toBe(false)
    expect(isRecent(sync.lastFullSyncAt)).toBe(true)
  })

  it('saves a correction of the balance history alone, once', async () => {
    const { vault, run } = open([deposit(1000, '2026-01-02'), billBuy(1000, 0.98, '2026-05-20'), billMatured(1000, '2026-06-08'), buy(1, 100, YESTERDAY)])
    await run(STOCK)
    const history = stockAccountOf(vault.payload!).balanceHistory!.map((point) => ({ ...point }))
    stockAccountOf(vault.payload!).balanceHistory = history.map((point, i) => (i < 5 ? { ...point, balance: 20 } : point))
    const saveVault = vi.spyOn(vault, 'saveVault').mockResolvedValue()
    vault.fileHandle = {} as FileSystemFileHandle

    await run(STOCK)
    expect(stockAccountOf(vault.payload!).balanceHistory).toEqual(history)
    expect(saveVault).toHaveBeenCalledTimes(1)

    await run(STOCK)
    expect(saveVault).toHaveBeenCalledTimes(1)
  })

  it('counts a held bill that the file has as a bond at its face value, in Positions and in the history', async () => {
    const { vault, run } = open([deposit(1000, '2026-01-02'), billBuy(1000, 0.98, '2026-05-20', { assetType: AssetType.Bond }), buy(1, 100, YESTERDAY)])
    const bill = vault.payload!.positions.find((p) => p.symbol === '912797ZZ9')!
    Object.assign(bill, { assetType: AssetType.Bond, currentPrice: 0.98, marketValue: 980 })
    await run(STOCK)

    const p = vault.payload!
    expect(p.positions.find((position) => position.symbol === bill.symbol)).toMatchObject({
      assetType: AssetType.CashEquivalent,
      currentPrice: 1,
      marketValue: 1000,
      unrealizedGainLoss: 20,
    })
    expect(p.taxLots.find((lot) => lot.symbol === bill.symbol)).toMatchObject({ currentValue: 1000 })
    expect(stockAccountOf(p)).toMatchObject({ cashBalance: -80, currentBalance: -80 + 1000 + 112 })
    expect(stockAccountOf(p).balanceHistory![0]).toEqual({ date: '2026-06-01', balance: 1020 })
  })

  it('downloads nothing without a file to write, and shows the change as unsaved', async () => {
    const { vault, run } = open()
    const createObjectURL = vi.spyOn(URL, 'createObjectURL')
    await run(STOCK)
    expect(vault.isDirty).toBe(true)
    expect(createObjectURL).not.toHaveBeenCalled()
  })

  it('changes nothing when the file is locked during the reads, also not in the next file', async () => {
    const { vault, sync } = open()
    const first = vault.payload!
    const before = JSON.stringify(first)
    const answer = fakeWorker(STOCK)
    const running = sync.start({
      ...FAST,
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (vault.payload === first) {
          vault.lockVault()
          vault.payload = stockPayload([buy(1, 1, YESTERDAY)])
        }
        return answer(input, init)
      }) as typeof fetch,
    })
    await running

    expect(JSON.stringify(first)).toBe(before)
    expect(vault.payload!.priceHistory).toEqual({})
    expect(vault.isDirty).toBe(false)
    expect(sync.view).toBe('never')
    expect(sync.sources).toEqual([])
  })

  it('keeps an edit that the user makes during the reads', async () => {
    const { vault, sync } = open()
    const answer = fakeWorker(STOCK)
    await sync.start({
      ...FAST,
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (vault.payload!.transactions.length === 1) vault.mutatePayload((p) => p.transactions.push(deposit(500, YESTERDAY)))
        return answer(input, init)
      }) as typeof fetch,
    })
    expect(vault.payload!.transactions).toHaveLength(2)
    expect(stockAccountOf(vault.payload!)).toMatchObject({ cashBalance: -500, currentBalance: 620 })
  })

  it('changes nothing and says so when the calculation fails', async () => {
    const { vault, sync, run } = open()
    vault.payload!.taxLots.push(null as never)
    const before = JSON.stringify(vault.payload)
    await run(STOCK)
    expect(sync.view).toBe('failed')
    expect(sync.lastError).not.toBeNull()
    expect(JSON.stringify(vault.payload)).toBe(before)
  })

  it('counts a day change from the day before, and keeps it after an edit', async () => {
    const { vault, run } = open()
    await run({ ...STOCK, history: { ABCD: [...closes(108.5).slice(0, -1), { date: TODAY, close: 110 }] }, price: { ABCD: 110 } })
    expect(vault.payload!.positions[0]).toMatchObject({ currentPrice: 110, dayGainLoss: 15, pricedOn: TODAY })
    useDataStore().addManual({
      ...{ accountId: 'acc1', type: TransactionType.DEPOSIT, assetType: AssetType.Stock, symbol: '', description: '', fees: 0, notes: null },
      quantity: null,
      price: 5,
      date: YESTERDAY,
    })
    expect(vault.payload!.positions[0]).toMatchObject({ currentPrice: 110, marketValue: 1100, dayGainLoss: 15 })
    expect(vault.payload!.lastSyncedAt).toBeNull()
  })

  it('works on a file with a record that has no symbol', async () => {
    const { vault, run } = open([deposit(5, YESTERDAY, { symbol: undefined as unknown as string }), buy(10, 100, YESTERDAY)])
    await run(STOCK)
    expect(vault.payload!.positions[0]).toMatchObject({ currentPrice: 112 })
  })

  it('does not read a stock that is sold and has its closes', async () => {
    const day = addDays(TODAY, -10)
    const { log, run } = open([buy(10, 100, day), sell(10, 100, addDays(TODAY, -8))], { priceHistory: { ABCD: closes(100, 30) } })
    await run({})
    expect(log).toEqual([])
  })
})

function addGold(): void {
  useNetWorthStore().addAsset({
    kind: AssetKind.PreciousMetals,
    displayName: 'Sample gold',
    metal: { metal: Metal.Gold, weight: 1, unit: WeightUnit.TroyOunce, purityPct: 100 },
  })
}

function isRecent(time: string | null | undefined): boolean {
  return Date.now() - Date.parse(time ?? '') < 60_000
}

describe('a Sync for the new symbols of an import', () => {
  const NEW: FakeServices = { history: { ABCD: closes(110), WXYZ: closes(50) }, fund: FUND }
  const importOf = (vault: ReturnType<typeof useVaultStore>, symbol: string) =>
    vault.mutatePayload((p) => {
      p.transactions.push(buy(2, 40, YESTERDAY, { symbol }))
      recalculateDerivedDataFromTransactions(p)
    })
  const historyOf = (log: string[], symbol: string) => log.filter((line) => line.startsWith(`history ${symbol} `)).length

  it('starts when a symbol has no price', async () => {
    const { vault, sync, log } = open()
    importOf(vault, 'WXYZ')
    await sync.readNewSymbols(['WXYZ'], { ...FAST, fetchImpl: fakeWorker(NEW, log) })
    expect(vault.payload!.positions.find((p) => p.symbol === 'WXYZ')).toMatchObject({ currentPrice: 50 })
  })

  it('does not start for a symbol that has closes, or that nobody holds', async () => {
    const { sync, log } = open(undefined, { priceHistory: { ABCD: closes(110) } })
    await sync.readNewSymbols(['ABCD', 'GONE'], { ...FAST, fetchImpl: fakeWorker(NEW, log) })
    expect(log).toEqual([])
  })

  it('starts after the running Sync ends, for a symbol which that Sync did not read', async () => {
    const { vault, sync, log } = open()
    vault.fileHandle = {} as FileSystemFileHandle
    const save = vi.spyOn(vault, 'saveVault').mockResolvedValue()
    save.mockImplementationOnce(async () => {
      importOf(vault, 'WXYZ')
      void sync.readNewSymbols(['WXYZ'])
    })
    await sync.start({ ...FAST, fetchImpl: fakeWorker(NEW, log) })
    await vi.waitFor(() => expect(sync.isRunning).toBe(false))
    expect(historyOf(log, 'WXYZ')).toBe(1)
    expect(historyOf(log, 'ABCD')).toBe(2)
    expect(vault.payload!.priceHistory.WXYZ).toBeDefined()
  })

  it('does not start again for a symbol which the running Sync read or named', async () => {
    const { vault, sync, log } = open()
    importOf(vault, 'NOPE')
    const running = sync.start({ ...FAST, fetchImpl: fakeWorker(NEW, log) })
    void sync.readNewSymbols(['NOPE'])
    await running
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(sync.isRunning).toBe(false)
    expect(historyOf(log, 'NOPE')).toBe(1)
    expect(sync.sources.find((source) => source.id === 'stocks')?.unlisted).toEqual(['NOPE'])
  })

  it('waits until the device is online, also with "Sync on open" off', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    const { vault, sync, log } = open(undefined, { syncOnOpen: false, lastFullSyncAt: minutesAgo(5) })
    importOf(vault, 'WXYZ')
    await sync.readNewSymbols(['WXYZ'])
    expect(log).toEqual([])

    vi.stubGlobal('fetch', fakeWorker(NEW, log))
    window.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(sync.view).toBe('fresh'))
    expect(historyOf(log, 'WXYZ')).toBe(1)
  })

  it('is needed after a Sync that ended without the symbol, also when the page is closed before it', async () => {
    const { vault, sync, log } = open(undefined, { lastFullSyncAt: minutesAgo(5) })
    // The import comes in after the last read, just before the Sync changes the data.
    vi.spyOn(letPage, 'letPageAnswer').mockImplementationOnce(async () => {
      vault.mutatePayload((p) => p.transactions.push(buy(2, 40, YESTERDAY, { symbol: 'WXYZ', importedAt: new Date().toISOString() })))
    })
    await sync.start({ ...FAST, fetchImpl: fakeWorker(NEW, log) })
    expect(historyOf(log, 'WXYZ')).toBe(0)
    expect(vault.payload!.priceHistory.ABCD).toBeDefined()
    expect(sync.view).not.toBe('fresh')

    const next = open(undefined, JSON.parse(JSON.stringify(vault.payload)) as VaultPayload)
    await next.run(NEW, 'startIfDue')
    expect(historyOf(next.log, 'WXYZ')).toBe(1)
    expect(next.sync.view).toBe('fresh')
  })

  describe('on the next open, soon after a full Sync', () => {
    const soon = { lastFullSyncAt: minutesAgo(5), priceHistory: { ABCD: closes(110) } }
    const imported = (minutes: number, symbol = 'WXYZ') => buy(2, 40, YESTERDAY, { symbol, importedAt: minutesAgo(minutes) })

    it('starts for a symbol that was imported after that Sync', async () => {
      const { log, run } = open([buy(10, 100, YESTERDAY), imported(1)], soon)
      await run(NEW, 'startIfDue')
      expect(historyOf(log, 'WXYZ')).toBe(1)
    })

    it('starts for a ticker that the user gave a fund, because the records are older', async () => {
      const { log, run } = open([buy(10, 100, YESTERDAY), imported(60)], { ...soon, fundTickers: { 'SAMPLE FUND': 'WXYZ' } })
      await run(NEW, 'startIfDue')
      expect(historyOf(log, 'WXYZ')).toBe(1)
    })

    it('does not start for a symbol which that Sync could not read, or a fund with no ticker', async () => {
      const { sync, log, run } = open([buy(10, 100, YESTERDAY), imported(60), imported(1, 'SAMPLE FUND')], { ...soon, fundTickers: { 'SAMPLE FUND': null } })
      await run(NEW, 'startIfDue')
      expect(log).toEqual([])
      expect(sync.view).toBe('fresh')
    })
  })

  it('forgets the symbols of a file that was locked', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    const { vault, sync, log } = open(undefined, { syncOnOpen: false })
    importOf(vault, 'WXYZ')
    await sync.readNewSymbols(['WXYZ'])
    vault.payload = stockPayload([buy(1, 1, YESTERDAY, { symbol: 'WXYZ' })], { syncOnOpen: false })
    vi.stubGlobal('fetch', fakeWorker(NEW, log))
    window.dispatchEvent(new Event('online'))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(log).toEqual([])
  })
})

describe('the close of one day', () => {
  const day = addDays(TODAY, -10)
  const history = [
    { date: addDays(day, -30), close: 7 },
    { date: addDays(day, -2), close: 9 },
    { date: addDays(day, 1), close: 11 },
  ]

  it('is the last close on or before the day, and changes nothing', async () => {
    const { vault, sync, log } = open()
    const before = JSON.stringify(vault.payload)
    const close = await sync.readClose('SMPLX', day, { ...FAST, fetchImpl: fakeWorker({ history: { SMPLX: history } }, log) })
    expect(close).toEqual({ date: addDays(day, -2), close: 9 })
    expect(log).toEqual(['history SMPLX 1mo'])
    expect(JSON.stringify(vault.payload)).toBe(before)
    expect(sync.sources).toEqual([])
  })

  it('comes from the file when it is saved', async () => {
    const { sync, log } = open(undefined, { priceHistory: { SMPLX: history } })
    expect(await sync.readClose('SMPLX', day, { ...FAST, fetchImpl: fakeWorker({}, log) })).toMatchObject({ close: 9 })
    expect(log).toEqual([])
  })

  it('is unlisted for a symbol that Yahoo does not know, and null with no answer or no price near the day', async () => {
    const { sync } = open()
    const read = (services: FakeServices) => sync.readClose('SMPLX', day, { ...FAST, fetchImpl: fakeWorker(services) })
    expect(await read({ history: {} })).toBe('unlisted')
    expect(await read({ historyStatus: 500 })).toBeNull()
    expect(await read({ history: { SMPLX: history.slice(2) } })).toBeNull()
  })

  it('is null offline', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    const { sync, log } = open()
    expect(await sync.readClose('SMPLX', day, { ...FAST, fetchImpl: fakeWorker({}, log) })).toBeNull()
    expect(log).toEqual([])
  })
})
