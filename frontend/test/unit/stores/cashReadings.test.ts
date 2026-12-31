import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCryptoStore } from '~/stores/crypto.store'
import { useDataStore } from '~/stores/data.store'
import { useImportStore } from '~/stores/import.store'
import { useNetWorthStore } from '~/stores/netWorth.store'
import { useSyncStore } from '~/stores/sync.store'
import { useVaultStore } from '~/stores/vault.store'
import { AccountType, AssetKind, ImportSource, TransactionType, ValuationMode } from '~/types/enums'
import { VaultStatus } from '~/types/vault'
import type { Account, CashReading, Transaction, VaultPayload } from '~/types/vault'
import { recalculateDerivedDataFromTransactions } from '~/utils/ledger'
import { buildNetWorth } from '~/utils/netWorth'
import { generateBalanceHistories } from '~/utils/stockBalances'
import { csvFile, schwab } from '../../helpers/bankFiles'
import { BUY, cryptoAccount, cryptoTx } from '../../helpers/crypto'
import { buy, deposit, dividend, sell, stockAccount, stockPayload } from '../../helpers/stock'
import { WORKER_URL, fakeWorker, setWorkerUrl } from '../../helpers/worker'

const TODAY = '2026-06-30'
const MARCH = '2026-03-02'
const CLOSES = [
  { date: '2026-01-05', close: 10 },
  { date: '2026-06-09', close: 12 },
]

function useDay(day: string): void {
  vi.setSystemTime(new Date(`${day}T12:00:00`))
}

function open(transactions: Transaction[], assets: Account[] = [stockAccount()], overrides: Partial<VaultPayload> = {}) {
  setActivePinia(createPinia())
  const vault = useVaultStore()
  const payload = stockPayload(transactions, { assets, priceHistory: { ABCD: CLOSES }, ...overrides })
  recalculateDerivedDataFromTransactions(payload)
  generateBalanceHistories(payload)
  vault.payload = payload
  vault.status = VaultStatus.UNLOCKED
  vault.isDirty = false
  const account = (id = 'acc1') => vault.payload!.assets.find((a) => a.id === id) as Account
  const on = (day: string, id = 'acc1') => account(id).balanceHistory!.findLast((point) => point.date <= day)?.balance
  return { vault, store: useNetWorthStore(), data: useDataStore(), account, on }
}

const reading = (date: string, amount: number): CashReading => ({ date, amount })
const withReadings = (...cashReadings: CashReading[]) => stockAccount('acc1', { cashReadings })
const nextWeek = () => useDay('2026-07-07')
const addDividend = () => useDataStore().addManual({ ...dividend(50, '2026-07-07'), type: TransactionType.Dividend })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  useDay(TODAY)
})

afterEach(() => {
  setWorkerUrl(null)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the cash of an investment account', () => {
  it('is $2,050 after $2,000 typed today and a $50 dividend next week, and its records stay as they are', () => {
    const { store, account, vault } = open([deposit(300, MARCH)])
    store.saveCash(TODAY, [{ accountId: 'acc1', amount: 2000 }])
    expect(account()).toMatchObject({ cashBalance: 2000, currentBalance: 2000, cashReadings: [reading(TODAY, 2000)] })
    expect(store.netWorth).toBe(2000)
    expect(vault.isDirty).toBe(true)

    nextWeek()
    addDividend()
    expect(account()).toMatchObject({ cashBalance: 2050, currentBalance: 2050 })
    expect(vault.payload!.transactions).toHaveLength(2)
  })

  it('takes no record of the day of the reading, whatever its time', () => {
    const { data, account } = open([deposit(300, MARCH)], [withReadings(reading(TODAY, 2000))])
    data.addManual({ ...deposit(10, `${TODAY}T23:30:00`), type: TransactionType.DEPOSIT })
    data.addManual({ ...deposit(5, `${TODAY}T00:00:00`), type: TransactionType.DEPOSIT })
    expect(account().cashBalance).toBe(2000)
  })

  it('follows each reading from its own day on, and today follows the newest', () => {
    const { store, account, on } = open([deposit(100, MARCH), deposit(40, '2026-06-22')], [withReadings(reading('2026-06-24', 700))])
    store.saveCash('2026-06-10', [{ accountId: 'acc1', amount: 500 }])
    expect(account().cashReadings).toEqual([reading('2026-06-10', 500), reading('2026-06-24', 700)])
    expect(account()).toMatchObject({ cashBalance: 700, currentBalance: 700 })
    expect(['2026-06-09', '2026-06-10', '2026-06-22', '2026-06-23', '2026-06-24', TODAY].map((day) => on(day))).toEqual([100, 500, 540, 540, 700, 700])
  })

  it('adds the value of the Positions', () => {
    const { store, account } = open([deposit(300, MARCH), buy(10, 9, MARCH)])
    expect(account()).toMatchObject({ cashBalance: 210, currentBalance: 330 })
    store.saveCash(TODAY, [{ accountId: 'acc1', amount: 1000 }])
    expect(account()).toMatchObject({ cashBalance: 1000, currentBalance: 1120 })
  })

  it('goes back to the records after a clear', () => {
    const { store, account, on } = open([deposit(300, MARCH), buy(10, 9, MARCH)], [withReadings(reading('2026-06-10', 500), reading('2026-06-24', 700))])
    expect(account().currentBalance).toBe(820)
    store.saveCash(TODAY, [{ accountId: 'acc1', amount: null }])
    expect(account()).toMatchObject({ cashBalance: 210, currentBalance: 330 })
    expect(account()).not.toHaveProperty('cashReadings')
    expect(on('2026-06-24')).toBe(330)
  })

  it('reads the date of the save when the cash is the same as the records', () => {
    const { store, account } = open([deposit(300, MARCH)])
    store.saveCash(TODAY, [{ accountId: 'acc1', amount: 300 }])
    expect(account().cashReadings).toEqual([reading(TODAY, 300)])
  })
})

describe('an investment account with no records', () => {
  const opening = (partial: Partial<Account> = {}) => stockAccount('acc1', { currentBalance: 5000, ...partial })

  it('is worth its reading, and keeps the balance of the days before it', () => {
    useDay('2026-06-23')
    const { store, account, on } = open([], [opening()])
    useDay(TODAY)
    store.saveCash('2026-06-25', [{ accountId: 'acc1', amount: 1500 }])
    expect(account()).toMatchObject({ cashBalance: 1500, currentBalance: 1500 })
    expect(['2026-06-23', '2026-06-24', '2026-06-25', TODAY].map((day) => on(day))).toEqual([5000, 5000, 1500, 1500])
    expect(store.netWorth).toBe(1500)
  })

  it('is worth 0 after a clear, also on the days that had the reading, and not the balance typed before', () => {
    useDay('2026-06-23')
    const { store, account, on } = open([], [opening()])
    useDay(TODAY)
    store.saveCash('2026-06-25', [{ accountId: 'acc1', amount: 1500 }])
    store.saveCash(TODAY, [{ accountId: 'acc1', amount: null }])
    expect(account()).toMatchObject({ cashBalance: 0, currentBalance: 0 })
    expect(['2026-06-24', '2026-06-25', '2026-06-29', TODAY].map((day) => on(day))).toEqual([5000, 0, 0, 0])
    expect(store.netWorth).toBe(0)
  })

  it('leaves the Friday before a weekend alone when the cash is typed and cleared on that weekend', () => {
    useDay('2026-06-26')
    const { store, account, on } = open([], [opening()])
    useDay('2026-06-27')
    store.saveCash('2026-06-27', [{ accountId: 'acc1', amount: 1500 }])
    expect(account().currentBalance).toBe(1500)
    expect(on('2026-06-26')).toBe(5000)
    store.saveCash('2026-06-27', [{ accountId: 'acc1', amount: null }])
    expect(account().currentBalance).toBe(0)
    expect(['2026-06-26', '2026-06-27'].map((day) => on(day))).toEqual([5000, 0])
  })

  it('stays at its reading when a record of another account changes, and on the days after it', () => {
    const { store, data, account, on } = open([], [opening(), stockAccount('acc2')])
    store.saveCash(TODAY, [{ accountId: 'acc1', amount: 1500 }])
    nextWeek()
    data.addManual({ ...deposit(10, '2026-07-07', { accountId: 'acc2' }), type: TransactionType.DEPOSIT })
    expect(account()).toMatchObject({ cashBalance: 1500, currentBalance: 1500 })
    expect(['2026-07-01', '2026-07-07'].map((day) => on(day))).toEqual([1500, 1500])
  })

  it('dates its balance by the save, also when the clear gives 0', () => {
    const { store, account } = open([], [opening({ lastUpdatedAt: '2026-01-01T00:00:00.000Z' })])
    store.saveCash(TODAY, [{ accountId: 'acc1', amount: 0 }])
    expect(account().lastUpdatedAt.slice(0, 10)).toBe(TODAY)
    account().lastUpdatedAt = '2026-01-01T00:00:00.000Z'
    store.saveCash(TODAY, [{ accountId: 'acc1', amount: null }])
    expect(account().lastUpdatedAt.slice(0, 10)).toBe(TODAY)
  })

  it('has its cash right after a calculation of the records alone, before any balance history is made', () => {
    const payload = stockPayload([], { assets: [stockAccount('acc1', { cashBalance: 7, currentBalance: 7, cashReadings: [reading(TODAY, 2000)] })] })
    recalculateDerivedDataFromTransactions(payload, TODAY)
    expect(payload.assets[0]).toMatchObject({ cashBalance: 2000, currentBalance: 2000 })
  })
})

describe('each path that calculates a balance keeps the reading', () => {
  const RECORDS = () => [deposit(300, MARCH), buy(10, 9, MARCH)]
  const start = () => {
    const file = open(RECORDS(), [withReadings(reading(TODAY, 2000))])
    nextWeek()
    return file
  }

  it('an added, a changed and a deleted record', () => {
    const { data, account } = start()
    const id = addDividend()
    expect(account()).toMatchObject({ cashBalance: 2050, currentBalance: 2170 })
    data.updateTransaction(id, { price: 60 })
    expect(account()).toMatchObject({ cashBalance: 2060, currentBalance: 2180 })
    data.deleteTransaction(id)
    expect(account()).toMatchObject({ cashBalance: 2000, currentBalance: 2120 })
  })

  it('a bank file', async () => {
    const { vault, account } = start()
    const imports = useImportStore()
    await imports.addFiles([csvFile('july.csv', schwab('07/06/2026,Funds Received,,SAMPLE BANK,,,,$25.00', '06/29/2026,Funds Received,,SAMPLE BANK,,,,$7.00'))])
    imports.commit(imports.calculate()!)
    expect(vault.payload!.transactions).toHaveLength(4)
    expect(account()).toMatchObject({ cashBalance: 2025, currentBalance: 2145 })
  })

  it('a bank file and a typed amount in one calculation', async () => {
    const { vault, account } = start()
    const imports = useImportStore()
    await imports.addFiles([csvFile('july.csv', schwab('07/06/2026,Funds Received,,SAMPLE BANK,,,,$25.00', '07/07/2026,Funds Received,,SAMPLE BANK,,,,$7.00'))])
    imports.commit(imports.calculate({ date: '2026-07-06', changes: [{ accountId: 'acc1', amount: 100 }] })!)
    expect(vault.payload!.transactions).toHaveLength(4)
    expect(account()).toMatchObject({ cashBalance: 107, currentBalance: 227 })
  })

  it('a Sync', async () => {
    const { account } = start()
    addDividend()
    setWorkerUrl(WORKER_URL)
    const closes = [...CLOSES, { date: '2026-07-07', close: 20 }]
    await useSyncStore().start({ delayMs: 0, retryDelayMs: 0, fetchImpl: fakeWorker({ history: { ABCD: closes }, price: { ABCD: 20 } }) })
    expect(account()).toMatchObject({ cashBalance: 2050, currentBalance: 2250 })
  })

  it('a rebuild of the ledger', () => {
    const { data, account } = start()
    vi.spyOn(useSyncStore(), 'start').mockResolvedValue(undefined)
    void data.rebuildLedger()
    expect(account()).toMatchObject({ cashBalance: 2000, currentBalance: 2120 })
  })

  it('a typed amount of another account', () => {
    const { store, vault, account } = start()
    vault.mutatePayload((p) => p.assets.push(stockAccount('acc2')))
    store.saveCash('2026-07-07', [{ accountId: 'acc2', amount: 9 }])
    expect(account()).toMatchObject({ cashBalance: 2000, currentBalance: 2120 })
    expect(account('acc2')).toMatchObject({ cashBalance: 9, currentBalance: 9 })
  })
})

describe('what a reading does not change', () => {
  it('leaves income, closed lots, tax lots and Positions as they are', () => {
    const records = [deposit(3000, MARCH), buy(10, 9, MARCH), buy(5, 10, '2026-03-05'), sell(12, 11, '2026-06-12'), dividend(20, '2026-06-26')]
    const accounts = [stockAccount(), cryptoAccount('w1')]
    const coin = cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 100, date: '2026-06-01T12:00:00' })
    const visible = (p: VaultPayload) =>
      JSON.parse(JSON.stringify([p.transactions, p.dividends, p.closedLots, p.taxLots, p.positions.map((position) => ({ ...position, snapshotAt: '' }))]))

    const { vault, store, data } = open([...records, coin], accounts)
    const before = visible(vault.payload!)
    store.saveCash('2026-06-10', [
      { accountId: 'acc1', amount: 7777 },
      { accountId: 'w1', amount: 55 },
    ])
    expect(visible(vault.payload!)).toEqual(before)
    vi.spyOn(useSyncStore(), 'start').mockResolvedValue(undefined)
    void data.rebuildLedger()
    expect(visible(vault.payload!)).toEqual(before)
  })
})

describe('the cash of a crypto account', () => {
  const coin = () => cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 100, date: '2026-06-01T12:00:00' })
  const wallet = (...cashReadings: CashReading[]) => ({ ...cryptoAccount('w1', 'Sample exchange'), ...(cashReadings.length > 0 ? { cashReadings } : {}) })

  it('adds to its Positions, and stays the same after a new record', () => {
    const { store, data, account } = open([coin()], [wallet()])
    store.saveCash(TODAY, [{ accountId: 'w1', amount: 40 }])
    expect(account('w1')).toMatchObject({ cashBalance: 40, currentBalance: 140 })
    nextWeek()
    data.addManual({ ...coin(), date: '2026-07-06T12:00:00', quantity: 2 })
    expect(account('w1')).toMatchObject({ cashBalance: 40, currentBalance: 340 })
  })

  it('stays after each edit of the Crypto page', () => {
    const uncategorized = {
      ...coin(),
      id: 'check',
      type: TransactionType.TRANSFER_IN,
      uncategorized: true,
      externalId: 'coinbase:1',
      importSource: ImportSource.COINBASE_SYNC,
    }
    const { account } = open([coin(), uncategorized], [wallet(reading(TODAY, 40))])
    const crypto = useCryptoStore()
    crypto.categorizeRecord('check', TransactionType.Staking)
    expect(account('w1')).toMatchObject({ cashBalance: 40, currentBalance: 240 })
    crypto.unlinkTransfer('none')
    expect(account('w1')).toMatchObject({ cashBalance: 40, currentBalance: 240 })
    crypto.setWorthless('BTC', true)
    expect(account('w1')).toMatchObject({ cashBalance: 40, currentBalance: 40 })
  })

  it('is its whole worth when it has no records, and 0 after a clear', () => {
    const { store, account, on } = open([], [wallet()])
    store.saveCash('2026-06-20', [{ accountId: 'w1', amount: 40 }])
    expect(account('w1')).toMatchObject({ cashBalance: 40, currentBalance: 40 })
    expect(on('2026-06-19', 'w1')).toBeUndefined()
    expect(on('2026-06-20', 'w1')).toBe(40)
    expect(store.netWorth).toBe(40)

    store.saveCash(TODAY, [{ accountId: 'w1', amount: null }])
    expect(account('w1')).toMatchObject({ cashBalance: 0, currentBalance: 0, balanceHistory: [] })
  })
})

describe('Net worth', () => {
  it('counts the Share of the cash, on a past day too', () => {
    const { store, vault } = open([deposit(100, MARCH)], [stockAccount('acc1', { sharePct: 50 })])
    store.saveCash('2026-06-10', [{ accountId: 'acc1', amount: 1000 }])
    expect(buildNetWorth(vault.payload!, '2026-06-09', TODAY).netWorth).toBe(50)
    expect(buildNetWorth(vault.payload!, '2026-06-10', TODAY).netWorth).toBe(500)
    expect(store.netWorth).toBe(500)
  })
})

describe('which accounts take cash', () => {
  it('refuses any other Asset, an unknown account and an amount that is no number, and changes nothing', () => {
    const cash = stockAccount('cash', { kind: AssetKind.Cash, type: AccountType.CASH, valuationMode: ValuationMode.Typed, currentBalance: 9 })
    const typed = stockAccount('typed', { valuationMode: ValuationMode.Typed })
    const { store, vault } = open([], [stockAccount(), cash, typed])
    const before = JSON.stringify(vault.payload)
    for (const accountId of ['cash', 'typed', 'nobody']) {
      expect(() =>
        store.saveCash(TODAY, [
          { accountId: 'acc1', amount: 5 },
          { accountId, amount: 5 },
        ]),
      ).toThrow('does not take a cash amount')
    }
    expect(() => store.saveCash(TODAY, [{ accountId: 'acc1', amount: Number.NaN }])).toThrow('number')
    expect(() => store.saveCash('2026-07-01', [{ accountId: 'acc1', amount: 5 }])).toThrow('future')
    expect(() => store.saveCash('06/30/2026', [{ accountId: 'acc1', amount: 5 }])).toThrow('YYYY-MM-DD')
    expect(JSON.stringify(vault.payload)).toBe(before)
  })

  it('loses its readings when it becomes a cash account, and they do not come back', () => {
    const { data, account } = open([deposit(300, MARCH)], [withReadings(reading(TODAY, 2000))])
    data.updateAccount('acc1', { displayName: 'Sample name' })
    expect(account().cashReadings).toHaveLength(1)
    data.updateAccount('acc1', { type: AccountType.CASH })
    expect(account().kind).toBe(AssetKind.Cash)
    expect(account()).not.toHaveProperty('cashReadings')
    data.updateAccount('acc1', { type: AccountType.BROKERAGE })
    addDividend()
    expect(account().cashBalance).toBe(300)
  })
})
