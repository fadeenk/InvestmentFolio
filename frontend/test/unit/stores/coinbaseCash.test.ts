import { generateKeyPairSync } from 'node:crypto'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCryptoStore } from '~/stores/crypto.store'
import { useNetWorthStore } from '~/stores/netWorth.store'
import { useSyncStore } from '~/stores/sync.store'
import { useVaultStore } from '~/stores/vault.store'
import { VaultStatus } from '~/types/vault'
import type { Account, CashReading } from '~/types/vault'
import { recalculateDerivedDataFromTransactions } from '~/utils/ledger'
import { cryptoAccount } from '../../helpers/crypto'
import { stockPayload } from '../../helpers/stock'
import { WORKER_URL, fakeWorker, setWorkerUrl } from '../../helpers/worker'
import type { FakeServices, FiatWallet } from '../../helpers/worker'

const PRIVATE_KEY = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'sec1', format: 'pem' }) as string
const TODAY = '2026-06-30'

type Answer = FiatWallet[] | 'fails'

const usd = (amount: unknown, id = 'usd'): FiatWallet => ({ id, code: 'USD', balance: { amount, currency: 'USD' } })
const eur = (amount: string): FiatWallet => ({ id: 'eur', code: 'EUR', balance: { amount, currency: 'EUR' } })
const services = (answer: Answer): FakeServices =>
  answer === 'fails' ? { coinbase: { accounts: [], records: {}, status: 401 } } : { coinbase: { accounts: [], records: {}, fiatWallets: answer } }

function open(cashReadings: CashReading[] = [], connections = 1) {
  setActivePinia(createPinia())
  const vault = useVaultStore()
  const payload = stockPayload([], {
    assets: [{ ...cryptoAccount('w1', 'Sample exchange'), ...(cashReadings.length > 0 ? { cashReadings } : {}) }, cryptoAccount('w2', 'Sample wallet')],
  })
  recalculateDerivedDataFromTransactions(payload, TODAY)
  vault.payload = payload
  vault.status = VaultStatus.UNLOCKED
  const crypto = useCryptoStore()
  for (let i = 0; i < connections; i++)
    crypto.addCoinbaseConnection({ accountId: 'w1', keyName: `organizations/o/apiKeys/sample-key-${i}`, privateKey: PRIVATE_KEY })
  vault.isDirty = false
  const sync = useSyncStore()
  const account = (id = 'w1') => vault.payload!.assets.find((asset) => asset.id === id) as Account

  const run = (answers: Answer[], duringRead: () => void = () => {}, how: 'start' | 'retryFailed' = 'start') => {
    let index = -1
    const fetchImpl: typeof fetch = async (input, init) => {
      if (String(init?.body).includes('"/v2/accounts"')) {
        index++
        duringRead()
      }
      return fakeWorker(services(answers[Math.max(index, 0)]!))(input, init)
    }
    return sync[how]({ delayMs: 0, retryDelayMs: 0, fetchImpl })
  }
  return { vault, sync, account, run, store: useNetWorthStore() }
}

beforeEach(() => {
  setWorkerUrl(WORKER_URL)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(`${TODAY}T12:00:00`))
})

afterEach(() => {
  setWorkerUrl(null)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const TYPED: CashReading = { date: '2026-06-20', amount: 900 }

describe('the USD wallet of Coinbase', () => {
  it('is the cash of the account from the day of the Sync on', async () => {
    const { vault, account, run, store } = open()
    await run([[usd('75.25')]])
    expect(account().cashReadings).toEqual([{ date: TODAY, amount: 75.25 }])
    expect(account()).toMatchObject({ cashBalance: 75.25, currentBalance: 75.25 })
    expect(account('w2')).not.toHaveProperty('cashReadings')
    expect(store.netWorth).toBe(75.25)
    expect(vault.isDirty).toBe(true)
  })

  it('replaces an amount that the user typed today, and keeps the older ones', async () => {
    const { account, run } = open([TYPED, { date: TODAY, amount: 5 }])
    await run([[usd('75.25')]])
    expect(account().cashReadings).toEqual([TYPED, { date: TODAY, amount: 75.25 }])
    expect(account().cashBalance).toBe(75.25)
  })

  it('adds the wallets up, to the cent', async () => {
    const { account, run } = open()
    await run([[usd('10.004', 'a'), usd('20.004', 'b')]])
    expect(account().cashReadings).toEqual([{ date: TODAY, amount: 30.01 }])
    expect(account().cashBalance).toBe(30.01)
  })

  it('writes nothing when the amount in effect is already the same', async () => {
    const { vault, account, run } = open([{ date: '2026-06-20', amount: 75.25 }])
    await run([[usd('75.2500')]])
    expect(account().cashReadings).toEqual([{ date: '2026-06-20', amount: 75.25 }])
    expect(vault.isDirty).toBe(false)
  })

  it('takes 0 as an amount, but writes no reading of 0 for an account that never had cash', async () => {
    const typed = open([TYPED])
    await typed.run([[usd('0.00')]])
    expect(typed.account().cashReadings).toEqual([TYPED, { date: TODAY, amount: 0 }])
    expect(typed.account()).toMatchObject({ cashBalance: 0, currentBalance: 0 })

    const empty = open()
    await empty.run([[usd('0.00')]])
    expect(empty.account()).not.toHaveProperty('cashReadings')
  })

  it('gets the local day on which the Sync ends', async () => {
    const { account, run } = open()
    vi.setSystemTime(new Date(`${TODAY}T23:59:50`))
    await run([[usd('75.25')]], () => vi.setSystemTime(new Date('2026-07-01T00:00:10')))
    expect(account().cashReadings).toEqual([{ date: '2026-07-01', amount: 75.25 }])
  })
})

describe('the saved cash stays', () => {
  it.each<[string, FiatWallet[]]>([
    ['there is no fiat wallet', []],
    ['there is only a EUR wallet', [eur('500.00')]],
    ['the wallet has no balance', [{ id: 'usd', code: 'USD' }]],
    ['the balance is null', [{ id: 'usd', code: 'USD', balance: null }]],
    ['the amount is a word', [usd('abc')]],
    ['the amount is empty', [usd('')]],
    ['the amount is missing', [usd(undefined)]],
    ['the amount is no plain number', [usd('0x10')]],
    ['the amount is too large to be a number', [usd('9'.repeat(400))]],
    ['one of two wallets has no amount', [usd('75.25', 'a'), usd('abc', 'b')]],
    ['the money is in another currency than the wallet', [{ id: 'usd', code: 'USD', balance: { amount: '75.25', currency: 'EUR' } }]],
    ['the wallet names no currency', [usd('10', 'a'), { id: 'b', balance: { amount: '75.25' } }]],
    ['only the money says USD', [{ id: 'b', balance: { amount: '75.25', currency: 'USD' } }]],
    ['only the wallet says USD', [{ id: 'usd', code: 'USD', balance: { amount: '75.25' } }]],
    ['a second wallet names no currency and holds EUR', [usd('10', 'a'), { id: 'b', balance: { amount: '75.25', currency: 'EUR' } }]],
    ['a second wallet is in EUR and its money in USD', [usd('10', 'a'), { id: 'b', code: 'EUR', balance: { amount: '75.25', currency: 'USD' } }]],
  ])('when %s', async (_, wallets) => {
    const { vault, sync, account, run } = open([TYPED])
    await run([wallets])
    expect(sync.view).toBe('fresh')
    expect(account().cashReadings).toEqual([TYPED])
    expect(account()).toMatchObject({ cashBalance: 900, currentBalance: 900 })
    expect(vault.isDirty).toBe(false)
  })

  it('when Coinbase does not answer', async () => {
    const { account, run } = open([TYPED])
    await run(['fails'])
    expect(account().cashReadings).toEqual([TYPED])
  })
})

it('leaves money in another currency out of the sum', async () => {
  const { account, run } = open()
  await run([[usd('75.25'), eur('500.00')]])
  expect(account().cashBalance).toBe(75.25)
})

describe('two connections of one account', () => {
  it('count each wallet once', async () => {
    const { account, run } = open([], 2)
    await run([
      [usd('75.25', 'shared'), usd('10', 'a')],
      [usd('75.25', 'shared'), usd('5', 'b')],
    ])
    expect(account().cashBalance).toBe(90.25)
  })

  it.each<[string, Answer]>([
    ['has no USD wallet', []],
    ['has no number', [usd('abc')]],
    ['does not answer', 'fails'],
  ])('keep the saved cash when one of them %s', async (_, answer) => {
    for (const answers of [
      [answer, [usd('75.25')]],
      [[usd('75.25')], answer],
    ]) {
      const { account, run } = open([TYPED], 2)
      await run(answers)
      expect(account().cashReadings).toEqual([TYPED])
    }
  })

  it('keep the saved cash when "Try again" reads only one of them, and the next Sync has both', async () => {
    const { account, run } = open([TYPED], 2)
    await run([[usd('75.25', 'a')], 'fails'])
    await run([[usd('5', 'b')]], undefined, 'retryFailed')
    expect(account().cashReadings).toEqual([TYPED])
    await run([[usd('75.25', 'a')], [usd('5', 'b')]])
    expect(account().cashBalance).toBe(80.25)
  })

  it('keep the saved cash when the user adds the second one during the Sync', async () => {
    const { account, run } = open([TYPED])
    await run([[usd('75.25')]], () => {
      useCryptoStore().addCoinbaseConnection({ accountId: 'w1', keyName: 'organizations/o/apiKeys/later', privateKey: PRIVATE_KEY })
    })
    expect(account().cashReadings).toEqual([TYPED])
  })
})

describe('an edit of the user during a Sync', () => {
  it.each<[string, number | null, CashReading[] | undefined]>([
    ['an amount', 40, [TYPED, { date: TODAY, amount: 40 }]],
    ['a clear', null, undefined],
  ])('keeps %s', async (_, amount, expected) => {
    const { account, run, store } = open([TYPED])
    await run([[usd('75.25')]], () => store.saveCash(TODAY, [{ accountId: 'w1', amount }]))
    expect(account().cashReadings).toEqual(expected)
    expect(account().cashBalance).toBe(amount ?? 0)
  })

  it('of another account changes nothing for this one', async () => {
    const { account, run, store } = open([TYPED])
    await run([[usd('75.25')]], () => store.saveCash(TODAY, [{ accountId: 'w2', amount: 40 }]))
    expect(account().cashBalance).toBe(75.25)
    expect(account('w2').cashBalance).toBe(40)
  })
})

it('puts no key, balance or raw answer in the console or in the status of the Sync', async () => {
  const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}))
  for (const wallets of [[usd('7531.25')], [usd('bad-7531.25')]]) {
    const { sync, run } = open([TYPED])
    await run([wallets])
    const shown = JSON.stringify([sync.sources, sync.lastExchangeResult, sync.lastError, logs.flatMap((log) => log.mock.calls)])
    expect(shown).not.toMatch(/7531|PRIVATE KEY|sample-key/)
  }
})
