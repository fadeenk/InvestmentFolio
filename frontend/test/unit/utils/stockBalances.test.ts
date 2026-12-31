import { describe, expect, it } from 'vitest'
import { AccountType, AssetKind, AssetType, ValuationMode } from '~/types/enums'
import type { Account, Transaction, VaultPayload } from '~/types/vault'
import { recalculateDerivedDataFromTransactions } from '~/utils/ledger'
import type { LivePrice } from '~/utils/priceReader'
import { BALANCE_HISTORY_START, applyLivePrices, generateBalanceHistories } from '~/utils/stockBalances'
import { cryptoAccount } from '../../helpers/crypto'
import { billBuy, billMatured, billSell, buy, deposit, sell, sharesIn, sharesOut, stockAccount, stockPayload } from '../../helpers/stock'

/** A Wednesday. */
const TODAY = '2026-06-10'

const CLOSES = [
  { date: '2026-06-01', close: 10 },
  { date: '2026-06-08', close: 11 },
  { date: '2026-06-09', close: 12 },
]

function file(transactions: Transaction[], overrides: Partial<VaultPayload> = {}): VaultPayload {
  const payload = stockPayload(transactions, { priceHistory: { ABCD: CLOSES }, ...overrides })
  recalculateDerivedDataFromTransactions(payload)
  return payload
}

function live(price: number, previousClose = 12, date = TODAY): Map<string, LivePrice> {
  return new Map([['ABCD', { price, previousClose, date }]])
}

function account(payload: VaultPayload, id = 'acc1'): Account {
  return payload.assets.find((a) => a.id === id) as Account
}

function sumOfPositions(payload: VaultPayload, id = 'acc1'): number {
  return payload.positions.reduce((sum, p) => sum + (p.accountId === id ? p.marketValue : 0), 0)
}

describe('applyLivePrices', () => {
  it('values each Position and each open lot at the price of now', () => {
    const payload = file([buy(10, 9, '2026-01-05'), buy(5, 14, '2026-02-05')])
    applyLivePrices(payload, live(13, 12.5), TODAY)
    expect(payload.positions[0]).toMatchObject({ currentPrice: 13, marketValue: 195, dayGainLoss: 7.5, dayGainLossPct: 4, pricedOn: TODAY })
    expect(payload.taxLots.map((l) => [l.currentValue, l.unrealizedGainLoss])).toEqual([
      [130, 40],
      [65, -5],
    ])
  })

  it('gives a price of an earlier day the date of that day', () => {
    const payload = file([buy(10, 9, '2026-01-05')])
    applyLivePrices(payload, live(12, 11, '2026-06-09'), TODAY)
    expect(payload.positions[0]!.pricedOn).toBe('2026-06-09')
  })

  it('keeps a newer price and its day change when no new price came', () => {
    const payload = file([buy(10, 9, '2026-01-05')])
    applyLivePrices(payload, live(13, 12.5), TODAY)
    applyLivePrices(payload, new Map(), TODAY)
    expect(payload.positions[0]).toMatchObject({ currentPrice: 13, marketValue: 130, dayGainLoss: 5, pricedOn: TODAY })
  })

  it('keeps the price of now over a close of the same day', () => {
    const payload = file([buy(10, 9, '2026-01-05')])
    payload.priceHistory.ABCD = [...CLOSES, { date: TODAY, close: 14 }]
    applyLivePrices(payload, live(15, 12), TODAY)
    applyLivePrices(payload, new Map(), TODAY)
    expect(payload.positions[0]).toMatchObject({ currentPrice: 15, dayGainLoss: 30 })
  })

  it('gives a day change to a fund whose newest close is already its price', () => {
    const payload = file([buy(10, 9, '2026-01-05')])
    expect(payload.positions[0]).toMatchObject({ currentPrice: 12, dayGainLoss: 0, pricedOn: '2026-06-09' })
    applyLivePrices(payload, new Map(), TODAY)
    expect(payload.positions[0]).toMatchObject({ currentPrice: 12, dayGainLoss: 10 })
  })

  it('uses the newest close of a fund that has its prices from a bank file', () => {
    const payload = file([buy(10, 9, '2026-01-05')])
    payload.priceHistory.ABCD = [...CLOSES, { date: TODAY, close: 14 }]
    applyLivePrices(payload, new Map(), TODAY)
    expect(payload.positions[0]).toMatchObject({ currentPrice: 14, marketValue: 140, dayGainLoss: 20, pricedOn: TODAY })
  })

  it('gives no gain to shares whose cost is missing', () => {
    const payload = file([buy(10, 100, '2026-01-05'), sharesIn(30, '2026-02-05')])
    applyLivePrices(payload, live(110, 110), TODAY)
    expect(payload.positions[0]).toMatchObject({ marketValue: 4400, unrealizedGainLoss: 100, unrealizedGainLossPct: 10 })
  })

  it('keeps a T-bill at its face value', () => {
    const payload = file([billBuy(1000, 0.99, '2026-05-05')])
    applyLivePrices(payload, new Map([['912797ZZ9', { price: 5, previousClose: 5, date: TODAY }]]), TODAY)
    expect(payload.positions[0]).toMatchObject({ currentPrice: 1, marketValue: 1000 })
  })

  it('leaves everything as it is when no value changes', () => {
    const payload = file([buy(10, 9, '2026-01-05')])
    applyLivePrices(payload, live(13), TODAY)
    const before = structuredClone(payload.positions)
    applyLivePrices(payload, live(13), TODAY)
    expect(payload.positions).toEqual(before)
  })
})

describe('generateBalanceHistories', () => {
  it('makes the balance equal the Positions plus cash, with a price of now that differs from the last close', () => {
    const payload = file([deposit(500, '2026-01-02'), buy(10.5, 9, '2026-01-05'), billBuy(100, 0.99, '2026-05-05')])
    applyLivePrices(payload, live(13.37), TODAY)
    generateBalanceHistories(payload, TODAY)
    const { currentBalance, cashBalance, balanceHistory } = account(payload)
    expect(cashBalance).toBe(306.5)
    expect(currentBalance).toBeCloseTo(sumOfPositions(payload) + cashBalance, 6)
    expect(balanceHistory!.at(-1)).toEqual({ date: TODAY, balance: currentBalance })
    expect(balanceHistory!.at(-2)).toEqual({ date: '2026-06-09', balance: 306.5 + 126 + 100 })
  })

  it('counts a Position whose price nobody knows at its average cost, as Positions does', () => {
    const payload = file([buy(10, 9, '2026-01-05')], { priceHistory: {} })
    generateBalanceHistories(payload, TODAY)
    expect(account(payload)).toMatchObject({ cashBalance: -90, currentBalance: 0 })
    expect(account(payload).balanceHistory!.map((p) => p.balance)).toEqual(Array(8).fill(0))
  })

  it('counts the newest snapshot of a Position only', () => {
    const payload = file([buy(10, 9, '2026-01-05')])
    payload.positions.unshift({ ...payload.positions[0]!, id: 'old', marketValue: 999, snapshotAt: '2026-01-06T00:00:00.000Z' })
    generateBalanceHistories(payload, TODAY)
    expect(account(payload).currentBalance).toBe(120 - 90)
  })

  it('keeps the opening balance that the user typed for an account with no records', () => {
    const payload = stockPayload([], { assets: [stockAccount('acc1', { currentBalance: 5000 })] })
    generateBalanceHistories(payload, '2026-06-09')
    generateBalanceHistories(payload, TODAY)
    generateBalanceHistories(payload, TODAY)
    expect(account(payload).currentBalance).toBe(5000)
    expect(account(payload).balanceHistory).toEqual([
      { date: '2026-06-09', balance: 5000 },
      { date: TODAY, balance: 5000 },
    ])
  })

  it('has the cash of a reading from its day on, and the records before it', () => {
    const readings = [{ date: '2026-06-03', amount: 500 }]
    const payload = file([deposit(100, '2026-01-02'), buy(10, 9, '2026-01-05'), deposit(20, '2026-06-08')], {
      assets: [stockAccount('acc1', { cashReadings: readings })],
    })
    expect(account(payload)).toMatchObject({ cashBalance: 520, currentBalance: 640 })
    generateBalanceHistories(payload, TODAY)
    expect(account(payload)).toMatchObject({ cashBalance: 520, currentBalance: 640 })
    expect(account(payload).balanceHistory!.map((p) => p.balance)).toEqual([110, 110, 600, 600, 600, 630, 640, 640])
  })

  it('counts a reading that is older than the first day of the history', () => {
    const payload = stockPayload([], { assets: [stockAccount('acc1', { currentBalance: 5000, cashReadings: [{ date: '2026-01-15', amount: 70 }] })] })
    generateBalanceHistories(payload, TODAY)
    expect(account(payload)).toMatchObject({ cashBalance: 70, currentBalance: 70 })
    expect(account(payload).balanceHistory!.map((p) => p.balance)).toEqual(Array(9).fill(70))
    expect(account(payload).balanceHistory![0]!.date).toBe('2026-01-15')
  })

  it('keeps the typed balance until the day of a reading that a device in another time zone dated tomorrow', () => {
    const payload = stockPayload([], { assets: [stockAccount('acc1', { currentBalance: 5000, cashReadings: [{ date: '2026-06-11', amount: 70 }] })] })
    recalculateDerivedDataFromTransactions(payload, TODAY)
    generateBalanceHistories(payload, TODAY)
    expect(account(payload).currentBalance).toBe(5000)
    expect(account(payload).balanceHistory).toEqual([{ date: TODAY, balance: 5000 }])
  })

  it('still calculates a cash account from its records when its value is calculated', () => {
    const payload = file([deposit(50, '2026-06-03')], { assets: [stockAccount('acc1', { kind: AssetKind.Cash, type: AccountType.CASH })] })
    generateBalanceHistories(payload, TODAY)
    expect(account(payload)).toMatchObject({ cashBalance: 50, currentBalance: 50 })
  })

  it('adds the parts of a cent before it rounds, as it did before there were readings', () => {
    const payload = file([deposit(10.004, '2026-06-01'), buy(1, 0, '2026-06-01')], { priceHistory: { ABCD: [{ date: '2026-06-01', close: 1.004 }] } })
    generateBalanceHistories(payload, TODAY)
    expect(account(payload).balanceHistory!.at(-2)!.balance).toBe(11.01)
  })

  it('leaves a typed account alone', () => {
    const payload = stockPayload([deposit(10, '2026-01-02')], {
      assets: [stockAccount('acc1', { valuationMode: ValuationMode.Typed, currentBalance: 77, cashBalance: 77 })],
    })
    generateBalanceHistories(payload, TODAY)
    expect(account(payload)).toMatchObject({ currentBalance: 77, cashBalance: 77 })
    expect(account(payload).balanceHistory).toBeUndefined()
  })

  it('has one point for each weekday, from the first day of the history to today', () => {
    const payload = file([deposit(50, '2026-06-03')])
    generateBalanceHistories(payload, TODAY)
    expect(account(payload).balanceHistory).toEqual([
      { date: BALANCE_HISTORY_START, balance: 0 },
      { date: '2026-06-02', balance: 0 },
      { date: '2026-06-03', balance: 50 },
      { date: '2026-06-04', balance: 50 },
      { date: '2026-06-05', balance: 50 },
      { date: '2026-06-08', balance: 50 },
      { date: '2026-06-09', balance: 50 },
      { date: TODAY, balance: 50 },
    ])
  })

  it('counts a record of the weekend in the balance on that weekend', () => {
    const payload = file([deposit(50, '2026-06-03'), deposit(25, '2026-06-06')])
    generateBalanceHistories(payload, '2026-06-07')
    expect(account(payload)).toMatchObject({ cashBalance: 75, currentBalance: 75 })
    expect(account(payload).balanceHistory!.at(-1)).toEqual({ date: '2026-06-05', balance: 50 })
  })

  it('has a point on the day of a reading and on December 31, also on a weekend', () => {
    const cashReadings = [{ date: '2028-12-23', amount: 500 }]
    const payload = file([deposit(50, '2026-06-03'), deposit(7, '2029-01-02')], { assets: [stockAccount('acc1', { cashReadings }), stockAccount('acc2')] })
    generateBalanceHistories(payload, '2029-01-03')
    const history = account(payload).balanceHistory!
    const pointOn = (date: string) => history.find((point) => point.date === date)?.balance
    const days = ['2028-12-22', '2028-12-23', '2028-12-24', '2028-12-25', '2028-12-30', '2028-12-31', '2029-01-01', '2029-01-02']
    expect(days.map(pointOn)).toEqual([50, 500, undefined, 500, undefined, 500, 500, 507])
    expect(history.map(({ date }) => date)).toEqual(history.map(({ date }) => date).toSorted())
  })

  it('has the reading of an account with no records on its own day, also before the first day of the history', () => {
    const payload = file([], { assets: [stockAccount('acc1', { cashReadings: [{ date: '2026-02-07', amount: 500 }] })] })
    generateBalanceHistories(payload, TODAY)
    expect(account(payload).balanceHistory!.slice(0, 2)).toEqual([
      { date: '2026-02-07', balance: 500 },
      { date: BALANCE_HISTORY_START, balance: 500 },
    ])
  })

  it('counts a holding with no close at its average cost of each day, with no step before today', () => {
    const records = [deposit(9000, '2026-01-02'), buy(100, 10, '2026-06-02'), buy(100, 30, '2026-06-04')]
    const payload = file(records, { priceHistory: {} })
    generateBalanceHistories(payload, TODAY)
    expect(account(payload).balanceHistory!.map((p) => p.balance)).toEqual([9000, 9000, 9000, 9000, 9000, 9000, 9000, 9000])
    expect(account(payload)).toMatchObject({ cashBalance: 5000, currentBalance: 9000 })

    const sold = file([...records, sell(200, 25, '2026-06-09')], { priceHistory: {} })
    generateBalanceHistories(sold, TODAY)
    expect(account(sold).balanceHistory!.map((p) => p.balance)).toEqual([9000, 9000, 9000, 9000, 9000, 9000, 10_000, 10_000])
  })

  it('uses the newest close on or before each day, and follows sales', () => {
    const payload = file([deposit(100, '2026-01-02'), buy(10, 10, '2026-06-02'), sell(10, 11, '2026-06-09')])
    generateBalanceHistories(payload, TODAY)
    expect(account(payload).balanceHistory!.map((p) => p.balance)).toEqual([100, 100, 100, 100, 100, 110, 110, 110])
  })

  it('counts shares that moved in and out, and no shares that were already counted', () => {
    const lastBalance = (transactions: Transaction[]) => {
      const payload = file(transactions, { priceHistory: { ABCD: [CLOSES[0]!] } })
      generateBalanceHistories(payload, TODAY)
      return account(payload)
        .balanceHistory!.slice(-2)
        .map((p) => p.balance)
    }
    expect(lastBalance([deposit(50, '2026-01-01'), sharesIn(30, '2026-01-02')])).toEqual([350, 350])
    expect(lastBalance([sharesIn(30, '2026-01-02'), sharesOut(10, '2026-01-03')])).toEqual([200, 200])
    expect(lastBalance([buy(30, 0, '2026-01-01'), sharesIn(30, '2026-01-02', { sameShares: true })])).toEqual([300, 300])
  })

  it('takes the kind of a symbol from its newest record', () => {
    const payload = file([buy(100, 1, '2026-06-01', { assetType: AssetType.Stock }), buy(100, 1, '2026-06-02', { assetType: AssetType.CashEquivalent })])
    generateBalanceHistories(payload, TODAY)
    expect(account(payload).balanceHistory!.at(-2)!.balance).toBe(0)
  })

  const plain = (assetType: AssetType): Partial<Transaction> => ({ symbol: 'BILLX', description: 'SAMPLE BILL', assetType })

  it.each([
    ['a sale recorded as a bond', billBuy(1000, 0.98, '2026-05-20', plain(AssetType.CashEquivalent)), billMatured(1000, '2026-06-08', plain(AssetType.Bond))],
    [
      'a purchase recorded as a bond',
      billBuy(1000, 0.98, '2026-05-20', plain(AssetType.Bond)),
      billMatured(1000, '2026-06-08', plain(AssetType.CashEquivalent)),
    ],
    ['a T-bill description', billBuy(1000, 0.98, '2026-05-20', { assetType: AssetType.Bond }), billMatured(1000, '2026-06-08', { assetType: AssetType.Bond })],
  ])('counts a bill at its face value on each day it was held: %s', (_name, bought, redeemed) => {
    const payload = file([deposit(1000, '2026-01-02'), bought, redeemed])
    generateBalanceHistories(payload, TODAY)
    expect(account(payload).balanceHistory!.map((p) => p.balance)).toEqual(Array(8).fill(1020))
  })

  it('counts the rest of a bill at its face value in Positions too, after a partial sale recorded as a bond', () => {
    const payload = file([
      deposit(1000, '2026-01-02'),
      billBuy(1000, 0.98, '2026-05-20', plain(AssetType.CashEquivalent)),
      billSell(400, 1, '2026-06-08', plain(AssetType.Bond)),
    ])
    generateBalanceHistories(payload, TODAY)
    expect(payload.positions).toMatchObject([{ assetType: AssetType.CashEquivalent, quantity: 600, currentPrice: 1, marketValue: 600 }])
    expect(account(payload).balanceHistory!.map((p) => p.balance)).toEqual(Array(8).fill(1020))
  })

  it('counts a stock at its closes when only an older purchase says cash equivalent', () => {
    const payload = file([buy(10, 10, '2026-06-01', { assetType: AssetType.CashEquivalent }), buy(10, 10, '2026-06-02'), sell(5, 10, '2026-06-03')])
    generateBalanceHistories(payload, TODAY)
    expect(account(payload).balanceHistory!.at(-2)!.balance).toBe(15 * 12 - 150)
  })

  it('counts a fund with the name of a bill at its closes when its records say fund', () => {
    const payload = file([buy(10, 10, '2026-06-01', { description: 'US TREASURY BILL FUND', assetType: AssetType.ETF })])
    generateBalanceHistories(payload, TODAY)
    expect(account(payload).balanceHistory!.at(-2)!.balance).toBe(10 * 12 - 100)
  })

  it('does not take the kind of a symbol from a coin with the same name', () => {
    const coin = buy(1, 5, '2026-06-05', { symbol: 'BILLX', accountId: 'coins', assetType: AssetType.Crypto })
    const payload = file([billBuy(1000, 1, '2026-05-20', plain(AssetType.CashEquivalent)), billMatured(1000, '2026-06-08', plain(AssetType.Bond)), coin], {
      assets: [stockAccount(), cryptoAccount('coins')],
    })
    generateBalanceHistories(payload, TODAY)
    expect(account(payload).balanceHistory!.map((p) => p.balance)).toEqual(Array(8).fill(0))
  })

  it('dates an account by the day its balance last changed', () => {
    const payload = file([buy(10, 9, '2026-01-05')])
    generateBalanceHistories(payload, TODAY)
    account(payload).lastUpdatedAt = '2026-01-06T00:00:00.000Z'
    generateBalanceHistories(payload, TODAY)
    expect(account(payload).lastUpdatedAt).toBe('2026-01-06T00:00:00.000Z')
    applyLivePrices(payload, live(13), TODAY)
    generateBalanceHistories(payload, TODAY)
    expect(account(payload).lastUpdatedAt > '2026-01-06T00:00:00.000Z').toBe(true)
  })
})
