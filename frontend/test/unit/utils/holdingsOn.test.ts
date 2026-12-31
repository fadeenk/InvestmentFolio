import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AllocationClass, AssetType } from '~/types/enums'
import type { VaultPayload } from '~/types/vault'
import { buildBreakdowns } from '~/utils/allocation'
import { holdingsOn } from '~/utils/holdingsOn'
import { recalculateDerivedDataFromTransactions } from '~/utils/ledger'
import { buildNetWorth } from '~/utils/netWorth'
import { generateBalanceHistories } from '~/utils/stockBalances'
import { BUY, cryptoAccount, cryptoTx } from '../../helpers/crypto'
import { billBuy, billMatured, buy, deposit, sell, stockAccount, stockPayload } from '../../helpers/stock'

const YEAR_END = '2026-12-31'
const TODAY = '2027-03-10'

function calculated(payload: VaultPayload): VaultPayload {
  recalculateDerivedDataFromTransactions(payload)
  generateBalanceHistories(payload, TODAY)
  return payload
}

const quantities = (payload: VaultPayload, date = YEAR_END) =>
  holdingsOn(payload, date, TODAY).positions.map(({ accountId, symbol, quantity, currentPrice, marketValue }) => ({
    accountId,
    symbol,
    quantity,
    currentPrice,
    marketValue,
  }))

describe('holdingsOn', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date(`${TODAY}T12:00:00`), toFake: ['Date'] }))
  afterEach(() => vi.useRealTimers())

  it('gives the shares and the close of the day, before a later sale and a later price', () => {
    const payload = calculated(
      stockPayload([deposit(2000, '2026-07-01'), buy(10, 100, '2026-07-02'), sell(4, 150, '2027-02-01'), buy(3, 20, '2027-02-02', { symbol: 'LATE' })], {
        priceHistory: {
          ABCD: [
            { date: '2026-07-02', close: 100 },
            { date: '2026-12-30', close: 120 },
            { date: '2027-01-04', close: 150 },
          ],
          LATE: [{ date: '2026-12-30', close: 20 }],
        },
      }),
    )
    expect(quantities(payload)).toEqual([{ accountId: 'acc1', symbol: 'ABCD', quantity: 10, currentPrice: 120, marketValue: 1200 }])
  })

  it('leaves the rest of the account value as the cash of the day', () => {
    const payload = calculated(
      stockPayload([deposit(2000, '2026-07-01'), buy(10, 100, '2026-07-02'), deposit(9000, '2027-01-15')], {
        priceHistory: { ABCD: [{ date: '2026-07-02', close: 100 }] },
      }),
    )
    const input = { ...payload, ...holdingsOn(payload, YEAR_END, TODAY) }
    const account = buildNetWorth(input, YEAR_END, TODAY).assets[0]!
    expect(account.value).toBe(2000)
    const cash = buildBreakdowns(input, { valuesOn: YEAR_END, today: TODAY }).assetClass.find((row) => row.key === AllocationClass.Cash)
    expect(cash).toMatchObject({ value: 1000, pct: 50 })
  })

  it('counts a T-bill at $1 for each $1 of face value, also when it matured since', () => {
    const payload = calculated(stockPayload([deposit(5000, '2026-11-01'), billBuy(5000, 0.98, '2026-11-02'), billMatured(5000, '2027-02-01')]))
    expect(holdingsOn(payload, YEAR_END, TODAY).positions).toMatchObject([{ quantity: 5000, marketValue: 5000, assetType: AssetType.CashEquivalent }])
  })

  it('has no Position for a holding that was sold before the day', () => {
    const payload = calculated(stockPayload([buy(10, 100, '2026-07-02'), sell(10, 110, '2026-12-31')]))
    expect(holdingsOn(payload, YEAR_END, TODAY).positions).toEqual([])
  })

  it('uses the saved price of the Position for a holding with no close, as the balance history does', () => {
    const payload = calculated(stockPayload([deposit(1000, '2026-07-01'), buy(10, 100, '2026-07-02')]))
    Object.assign(payload.positions[0]!, { currentPrice: 130, pricedOn: '2026-12-30' })
    generateBalanceHistories(payload, TODAY)
    expect(quantities(payload)).toMatchObject([{ currentPrice: 130, marketValue: 1300 }])
    expect(buildNetWorth(payload, YEAR_END, TODAY).netWorth).toBe(1300)
  })

  it('counts a holding with a saved price and no close at its average cost on older days after a full sale', () => {
    const payload = calculated(stockPayload([deposit(1000, '2026-07-01'), buy(10, 100, '2026-07-02')]))
    Object.assign(payload.positions[0]!, { currentPrice: 130, marketValue: 1300, pricedOn: '2026-12-30' })
    generateBalanceHistories(payload, TODAY)
    expect(buildNetWorth(payload, YEAR_END, TODAY).netWorth).toBe(1300)

    payload.transactions.push(sell(10, 130, '2027-01-04'))
    calculated(payload)
    expect(payload.positions).toEqual([])
    expect(quantities(payload)).toMatchObject([{ currentPrice: 100, marketValue: 1000 }])
    expect(buildNetWorth(payload, YEAR_END, TODAY).netWorth).toBe(1000)
  })

  it('uses the average cost of the day for a holding that nobody ever priced', () => {
    const payload = calculated(
      stockPayload([
        deposit(9000, '2026-07-01'),
        buy(10, 100, '2026-07-02'),
        buy(10, 200, '2026-08-03'),
        buy(20, 300, '2027-01-04'),
        sell(40, 1, '2027-02-01'),
      ]),
    )
    expect(quantities(payload)).toMatchObject([{ quantity: 20, currentPrice: 150, marketValue: 3000 }])
    expect(quantities(payload, '2026-07-31')).toMatchObject([{ quantity: 10, currentPrice: 100, marketValue: 1000 }])
    expect(buildNetWorth(payload, YEAR_END, TODAY).netWorth).toBe(9000)
  })

  it('keeps the same symbol of two accounts apart', () => {
    const payload = calculated(
      stockPayload([buy(10, 100, '2026-07-02'), buy(2, 100, '2026-07-02', { accountId: 'acc2' })], { assets: [stockAccount('acc1'), stockAccount('acc2')] }),
    )
    expect(quantities(payload)).toMatchObject([
      { accountId: 'acc1', quantity: 10 },
      { accountId: 'acc2', quantity: 2 },
    ])
  })

  it('gives a crypto account the cash reading of the day, not a later one', () => {
    const wallet = {
      ...cryptoAccount('w1'),
      cashBalance: 900,
      cashReadings: [
        { date: '2026-12-01', amount: 250 },
        { date: '2027-01-20', amount: 900 },
      ],
    }
    const payload = stockPayload([cryptoTx({ accountId: 'w1', type: BUY, symbol: 'ETH', quantity: 1, price: 2000, date: '2026-07-01' })], { assets: [wallet] })
    const cashOn = (date: string) => holdingsOn(payload, date, TODAY).assets[0]
    expect(cashOn(YEAR_END)).toMatchObject({ cashBalance: 250 })
    expect(cashOn('2026-11-30')).toMatchObject({ cashBalance: 0 })
    expect(cashOn(TODAY)).toMatchObject({ cashBalance: 900 })
    expect(holdingsOn(payload, YEAR_END, TODAY).positions).toEqual([])
    expect(wallet.cashBalance).toBe(900)
  })

  it('gives the Positions of the file for today', () => {
    const payload = calculated(stockPayload([buy(10, 100, '2026-07-02')]))
    expect(holdingsOn(payload, TODAY, TODAY).positions).toEqual(payload.positions)
  })
})
