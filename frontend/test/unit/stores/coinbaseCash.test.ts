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
import { coinbaseRecord } from '../../helpers/coinbase'
import { cryptoAccount } from '../../helpers/crypto'
import { stockPayload } from '../../helpers/stock'
import { WORKER_URL, fakeWorker, fiatAccount, setWorkerUrl } from '../../helpers/worker'
import type { BrokerageAccount, BrokerageAnswer, FakeServices } from '../../helpers/worker'

const PRIVATE_KEY = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'sec1', format: 'pem' }) as string
const TODAY = '2026-06-30'
const CASH_PATH = '"/api/v3/brokerage/accounts"'

type Answer = BrokerageAccount[] | BrokerageAnswer | 'fails'

const usd = (available: unknown, uuid = 'usd', hold: unknown = '0'): BrokerageAccount => fiatAccount('USD', available, hold, uuid)
const onHold = (available: unknown, hold: unknown): BrokerageAccount => usd(available, 'usd', hold)
const eur = (available: string): BrokerageAccount => fiatAccount('EUR', available)
const text = (body: unknown): BrokerageAnswer => ({ pages: [[usd('75.25')]], text: JSON.stringify(body) })
const services = (answer: Answer): FakeServices => {
  if (answer === 'fails') return { coinbase: { accounts: [], records: {}, status: 401 } }
  return { coinbase: { accounts: [], records: {}, brokerage: Array.isArray(answer) ? { pages: [answer] } : answer } }
}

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

describe('the USD that open orders hold', () => {
  it.each<[string, BrokerageAccount, number]>([
    ['all of it', onHold('0', '1234.567890123456789'), 1234.57],
    ['a part of it', onHold('200.004999999999999', '1000.004999999999999'), 1200.01],
    ['none of it', onHold('75.25', '0.00'), 75.25],
  ])('is a part of the cash: %s', async (_, account, amount) => {
    const { account: saved, run } = open([TYPED])
    await run([[account]])
    expect(saved().cashReadings).toEqual([TYPED, { date: TODAY, amount }])
    expect(saved()).toMatchObject({ cashBalance: amount, currentBalance: amount })
  })
})

it('adds the USD accounts of every page up, and leaves the coins out', async () => {
  const { account, run } = open()
  const btc: BrokerageAccount = {
    uuid: 'btc',
    type: 'ACCOUNT_TYPE_CRYPTO',
    currency: 'BTC',
    available_balance: { value: '3', currency: 'BTC' },
    hold: { value: '1', currency: 'BTC' },
  }
  await run([{ pages: [[btc], [usd('10', 'a', '20')], [usd('5.5', 'b')]] }])
  expect(account().cashReadings).toEqual([{ date: TODAY, amount: 35.5 }])
})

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
  it.each<[string, Answer]>([
    ['the Worker does not know the path', { pages: [[usd('75.25')]], status: 400 }],
    ['the key may not read it', { pages: [[usd('75.25')]], status: 403 }],
    ['Coinbase has an error', { pages: [[usd('75.25')]], status: 500 }],
    ['the answer is no JSON', { pages: [[usd('75.25')]], text: '<html>' }],
    ['the answer is null', text(null)],
    ['the answer has no accounts', text({ has_next: false, cursor: '' })],
    ['the accounts are no list', text({ accounts: {}, has_next: false, cursor: '' })],
    ['an account is null', text({ accounts: [usd('75.25'), null], has_next: false, cursor: '' })],
    ['the answer does not say if there is more', text({ accounts: [usd('75.25')], cursor: '' })],
    ['there is more, and no cursor', text({ accounts: [usd('75.25')], has_next: true, cursor: '' })],
    ['the cursor stays the same', text({ accounts: [usd('75.25')], has_next: true, cursor: 'same' })],
    ['there is no fiat account', []],
    ['there is only a EUR account', [eur('500.00')]],
    ['the account has no id', [{ ...usd('75.25'), uuid: undefined }]],
    ['the available balance is missing', [{ ...usd('75.25'), available_balance: undefined }]],
    ['the available balance is null', [{ ...usd('75.25'), available_balance: null }]],
    ['the hold is missing', [{ ...usd('75.25'), hold: undefined }]],
    ['the hold is null', [{ ...usd('75.25'), hold: null }]],
    ['the hold is a word', [onHold('75.25', 'abc')]],
    ['the hold is empty', [onHold('75.25', '')]],
    ['the amount is a word', [usd('abc')]],
    ['the amount is empty', [usd('')]],
    ['the amount is missing', [usd(undefined)]],
    ['the amount is no plain number', [usd('0x10')]],
    ['the amount is too large to be a number', [usd('9'.repeat(400))]],
    ['one of two accounts has no amount', [usd('75.25', 'a'), usd('abc', 'b')]],
    ['the available money is in another currency than the account', [{ ...usd('75.25'), available_balance: { value: '75.25', currency: 'EUR' } }]],
    ['the hold is in another currency than the account', [{ ...usd('75.25'), hold: { value: '5', currency: 'EUR' } }]],
    ['the money names no currency', [{ ...usd('75.25'), available_balance: { value: '75.25' } }]],
    ['an account names no currency', [usd('10', 'a'), { ...usd('75.25', 'b'), currency: undefined }]],
    ['an account is in EUR and its money in USD', [usd('10', 'a'), { ...usd('75.25', 'b'), currency: 'EUR' }]],
  ])('when %s', async (_, answer) => {
    const { vault, sync, account, run } = open([TYPED])
    await run([answer])
    expect(sync.view).toBe('fresh')
    expect(account().cashReadings).toEqual([TYPED])
    expect(account()).toMatchObject({ cashBalance: 900, currentBalance: 900 })
    expect(vault.isDirty).toBe(false)
  })

  it.each<[string, () => Promise<Response>]>([
    ['is refused', async () => new Response('{"error":"Path is not allowed"}', { status: 400 })],
    ['is cut off', () => Promise.reject(new Error('network down'))],
    ['gets no answer in time', () => new Promise(() => {})],
  ])('and the new records go in, when the read of the cash %s', async (_, readCash) => {
    const { vault, sync, account } = open([TYPED])
    const buy = coinbaseRecord({ id: 'r1', type: 'buy' }, 'BTC', '1', '100.00')
    const answer = fakeWorker({ coinbase: { accounts: ['btc'], records: { btc: [buy] }, brokerage: { pages: [[usd('75.25')]] } } })
    const fetchImpl: typeof fetch = (input, init) => (String(init?.body).includes(CASH_PATH) ? readCash() : answer(input, init))
    await sync.start({ delayMs: 0, retryDelayMs: 0, timeoutMs: 200, fetchImpl })

    expect(vault.payload!.transactions).toMatchObject([{ externalId: 'coinbase:r1', symbol: 'BTC' }])
    expect(sync.lastExchangeResult?.connections).toMatchObject([{ added: 1, error: null }])
    expect(account().cashReadings).toEqual([TYPED])
    expect(account().cashBalance).toBe(900)
  })

  it('when the second page of the cash fails', async () => {
    const { sync, account } = open([TYPED])
    const answer = fakeWorker(services({ pages: [[usd('75.25', 'a')], [usd('5', 'b')]] }))
    let secondPages = 0
    const fetchImpl: typeof fetch = async (input, init) => {
      if (!String(init?.body).includes('"cursor":"page-1"')) return answer(input, init)
      secondPages++
      return new Response('{}', { status: 500 })
    }
    await sync.start({ delayMs: 0, retryDelayMs: 0, fetchImpl })
    expect(secondPages).toBe(1)
    expect(account().cashReadings).toEqual([TYPED])
  })

  it('when Coinbase does not answer', async () => {
    const { account, run } = open([TYPED])
    await run(['fails'])
    expect(account().cashReadings).toEqual([TYPED])
  })
})

it.each<[string, BrokerageAccount]>([
  ['with a hold', eur('500.00')],
  ['with no hold', { ...eur('500.00'), hold: null }],
])('leaves an account in another currency out of the sum: %s', async (_, foreign) => {
  const { account, run } = open()
  await run([[usd('75.25'), foreign]])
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
    ['may not read the cash', { pages: [[usd('10', 'other')]], status: 403 }],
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
  for (const wallets of [[usd('7531.25')], [usd('bad-7531.25')], { pages: [], status: 500, text: '{"error":"7531.25"}' }]) {
    const { sync, run } = open([TYPED])
    await run([wallets])
    const shown = JSON.stringify([sync.sources, sync.lastExchangeResult, sync.lastError, logs.flatMap((log) => log.mock.calls)])
    expect(shown).not.toMatch(/7531|PRIVATE KEY|sample-key/)
  }
})
