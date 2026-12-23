import { describe, expect, it } from 'vitest'
import { AssetKind, AssetType, ImportSource, Metal, TransactionType, ValuationMode, WeightUnit } from '~/types/enums'
import type { PricePoint, VaultPayload } from '~/types/vault'
import { recalculateDerivedDataFromTransactions } from '~/utils/ledger'
import { addDays } from '~/utils/netWorth'
import { planPrices, rangeFrom } from '~/utils/pricePlan'
import { otherAsset } from '../../helpers/allocation'
import { BUY, SELL, cryptoAccount, cryptoPayload, cryptoTx } from '../../helpers/crypto'
import { billBuy, billMatured, billSell, buy, sell, sharesIn, stockPayload, stockTx } from '../../helpers/stock'

const TODAY = '2026-12-01'

/** One close for each day from `from` to `to`. */
function daily(from: string, to: string): PricePoint[] {
  const points: PricePoint[] = []
  for (let date = from; date <= to; date = addDays(date, 1)) points.push({ date, close: 10 })
  return points
}

function plan(payload: VaultPayload, incoming?: ReadonlyMap<string, string>) {
  recalculateDerivedDataFromTransactions(payload)
  return planPrices(payload, { today: TODAY, incoming })
}

const symbols = (payload: VaultPayload) => plan(payload).needs.map((need) => need.symbol)

describe('planPrices: stocks', () => {
  it('reads a held stock from a week before its last saved close, and wants its price of now', () => {
    const payload = stockPayload([buy(10, 100, '2026-07-01')], { priceHistory: { ABCD: daily('2026-07-01', '2026-11-24') } })

    expect(plan(payload).needs).toEqual([{ kind: 'stock', symbol: 'ABCD', name: 'ABCD', from: '2026-11-17', hole: null, held: true, live: true }])
  })

  it('reads a new stock from the day it was bought, and not from before the balance chart starts', () => {
    expect(plan(stockPayload([buy(10, 100, '2026-09-10')])).needs[0]!.from).toBe('2026-09-10')
    expect(plan(stockPayload([buy(10, 100, '2019-01-05')])).needs[0]!.from).toBe('2026-06-01')
  })

  it('reads the older days too when a purchase from before the saved closes was added', () => {
    const payload = stockPayload([buy(10, 100, '2026-07-01'), buy(5, 100, '2026-10-01')], { priceHistory: { ABCD: daily('2026-10-01', '2026-11-30') } })

    expect(plan(payload).needs[0]!.from).toBe('2026-07-01')
  })

  it('reads a sold stock only when the days it was held have a hole', () => {
    const records = [buy(10, 100, '2026-07-01'), sell(10, 120, '2026-09-01')]

    expect(symbols(stockPayload(records, { priceHistory: { ABCD: daily('2026-07-01', '2026-09-01') } }))).toEqual([])
    // A weekend and a holiday are no hole.
    const weekdays = daily('2026-07-01', '2026-09-01').filter((p) => ![0, 6].includes(new Date(p.date).getUTCDay()))
    expect(symbols(stockPayload(records, { priceHistory: { ABCD: weekdays } }))).toEqual([])

    const withHole = [...daily('2026-07-01', '2026-07-20'), ...daily('2026-08-10', '2026-09-01')]
    expect(plan(stockPayload(records, { priceHistory: { ABCD: withHole } })).needs).toEqual([
      { kind: 'stock', symbol: 'ABCD', name: 'ABCD', from: '2026-07-20', hole: '2026-07-20', held: false, live: false },
    ])
    expect(plan(stockPayload(records, { priceHistory: { ABCD: daily('2026-07-01', '2026-08-10') } })).needs[0]!.from).toBe('2026-08-10')
    expect(plan(stockPayload(records)).needs[0]!.from).toBe('2026-07-01')
  })

  it('does not read a stock that was sold before the balance chart starts, or on the day it was bought', () => {
    expect(symbols(stockPayload([buy(10, 100, '2024-07-01'), sell(10, 120, '2025-09-01')]))).toEqual([])
    expect(symbols(stockPayload([buy(10, 100, '2026-07-01'), sell(10, 120, '2026-07-01')]))).toEqual([])
  })

  it('never reads a symbol that has only dividends or interest', () => {
    const records = [
      stockTx({ type: TransactionType.Dividend, symbol: 'DIVX', price: 12, date: '2026-07-01' }),
      stockTx({ type: TransactionType.Interest, symbol: 'INTX', price: 3, date: '2026-07-01' }),
    ]
    expect(symbols(stockPayload(records))).toEqual([])
  })

  it('never reads a cash equivalent, a bill or a record with no symbol', () => {
    const noSymbol = { ...buy(1, 1, '2026-07-01'), symbol: undefined as unknown as string }
    const cash = buy(500, 1, '2026-07-01', { symbol: 'CASHX', assetType: AssetType.CashEquivalent })
    expect(symbols(stockPayload([noSymbol, cash, billBuy(1000, 0.99, '2026-07-01')]))).toEqual([])
  })

  it('never reads a bill whose sale was recorded as a bond', () => {
    const kind = (assetType: AssetType) => ({ symbol: 'BILLX', description: 'SAMPLE BILL', assetType })
    const bought = billBuy(1000, 0.98, '2026-06-05', kind(AssetType.CashEquivalent))
    expect(symbols(stockPayload([bought, billMatured(1000, '2026-07-01', kind(AssetType.Bond))]))).toEqual([])
    expect(symbols(stockPayload([bought, billSell(400, 1, '2026-07-01', kind(AssetType.Bond))]))).toEqual([])
  })

  it('counts shares that came from another broker as held', () => {
    expect(symbols(stockPayload([sharesIn(30, '2026-07-01')]))).toEqual(['ABCD'])
  })

  it('reads a Position that no record explains', () => {
    const payload = stockPayload([buy(10, 100, '2026-07-01')])
    recalculateDerivedDataFromTransactions(payload)
    payload.transactions = []

    expect(planPrices(payload, { today: TODAY }).needs.map((need) => [need.symbol, need.from])).toEqual([['ABCD', TODAY]])
  })

  it('takes the newest Position of a symbol, so an older one does not make a sold stock held', () => {
    const payload = stockPayload([buy(10, 100, '2026-07-01')])
    recalculateDerivedDataFromTransactions(payload)
    payload.transactions = []
    const [position] = payload.positions
    payload.positions = [
      { ...position!, snapshotAt: '2026-07-02T10:00:00.000Z' },
      { ...position!, id: 'newer', quantity: 0, snapshotAt: '2026-08-02T10:00:00.000Z' },
    ]

    expect(planPrices(payload, { today: TODAY }).needs).toEqual([])
  })

  it('lists a held fund that has no public ticker with the date of its price from the file', () => {
    const fund = (symbol: string) => buy(5, 20, '2026-07-01', { symbol, assetType: AssetType.MutualFund })
    const payload = stockPayload([fund('00000X111'), fund('00000X222')], { priceHistory: { '00000X111': [{ date: '2026-11-14', close: 21 }] } })

    expect(plan(payload)).toEqual({
      needs: [],
      fromFile: [
        { symbol: '00000X111', date: '2026-11-14' },
        { symbol: '00000X222', date: null },
      ],
    })
  })
})

describe('planPrices: coins', () => {
  const held = (partial = {}) => cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 100, date: '2026-07-01T10:00:00', ...partial })

  it('reads a held coin from a week before its last saved close', () => {
    const payload = cryptoPayload({ transactions: [held()], priceHistory: { 'BTC-USD': daily('2026-07-01', '2026-11-30') } })

    expect(plan(payload).needs).toEqual([{ kind: 'coin', symbol: 'BTC-USD', name: 'BTC', from: '2026-11-23', hole: null, held: true, live: false }])
  })

  it('reads a coin that was sold only when the days it was held have a hole', () => {
    const records = [held(), cryptoTx({ accountId: 'w1', type: SELL, symbol: 'BTC', quantity: 1, price: 120, date: '2026-08-01T10:00:00' })]

    expect(symbols(cryptoPayload({ transactions: records, priceHistory: { 'BTC-USD': daily('2026-07-01', '2026-08-01') } }))).toEqual([])
    expect(symbols(cryptoPayload({ transactions: records }))).toEqual(['BTC-USD'])
  })

  it('reaches back to the first synced record that has no price', () => {
    const reward = held({ type: TransactionType.Staking, price: 0, date: '2026-03-05T10:00:00', importSource: ImportSource.COINBASE_SYNC })
    const payload = cryptoPayload({ transactions: [held(), reward], priceHistory: { 'BTC-USD': daily('2026-07-01', '2026-11-30') } })

    expect(plan(payload).needs[0]!.from).toBe('2026-03-05')
  })

  it('does not read a coin that the user marked worthless', () => {
    expect(symbols(cryptoPayload({ transactions: [held()], worthlessCoins: ['BTC'] }))).toEqual([])
  })

  it('reads the coins of new records that are not in the file yet', () => {
    const payload = cryptoPayload({ transactions: [held()], priceHistory: { 'BTC-USD': daily('2026-07-01', '2026-11-30') } })
    const incoming = new Map([
      ['BTC', '2026-06-10'],
      ['ETH', '2026-11-29'],
    ])

    expect(plan(payload, incoming).needs.map((need) => [need.name, need.from])).toEqual([
      ['BTC', '2026-06-10'],
      ['ETH', '2026-11-29'],
    ])
  })

  it('does not mix a coin with a stock of the same ticker', () => {
    const payload = stockPayload([buy(1, 1, '2026-07-01', { symbol: 'BTC' })])
    payload.assets.push(cryptoAccount('w1'))
    payload.transactions.push(held())

    expect(plan(payload).needs.map((need) => [need.kind, need.symbol])).toEqual([
      ['stock', 'BTC'],
      ['coin', 'BTC-USD'],
    ])
  })
})

describe('planPrices: a hole that Yahoo could not fill', () => {
  // Bought in 2016. The first close of Yahoo is from the end of 2017.
  const coin = cryptoTx({ accountId: 'w1', type: BUY, symbol: 'ETH', quantity: 1, price: 10, date: '2016-03-01T10:00:00' })
  const closes = { 'ETH-USD': daily('2017-11-09', '2026-11-30') }
  const from = (askedOn: string | null, partial: Partial<VaultPayload> = {}) =>
    plan(
      cryptoPayload({
        transactions: [coin],
        priceHistory: closes,
        ...(askedOn === null ? {} : { priceGaps: { 'ETH-USD': { from: '2016-03-01', askedOn } } }),
        ...partial,
      }),
    ).needs.map((need) => need.from)

  it('is not read again for 30 days, and the coin is read from its last close', () => {
    expect(from(null)).toEqual(['2016-03-01'])
    expect(from('2026-12-01')).toEqual(['2026-11-23'])
    expect(from('2026-11-01')).toEqual(['2026-11-23'])
    expect(from('2026-10-31')).toEqual(['2016-03-01'])
    // The clock was wrong.
    expect(from('2027-01-01')).toEqual(['2016-03-01'])
  })

  it('does not hide an older day, or a hole that came later', () => {
    const older = { ...coin, id: 'older', date: '2015-08-01T10:00:00' }
    expect(from('2026-11-20', { transactions: [older, coin] })).toEqual(['2015-08-01'])
    const later = { 'ETH-USD': [...daily('2017-11-09', '2026-11-15'), ...daily('2026-11-28', '2026-11-30')] }
    expect(from('2026-11-20', { priceHistory: later })).toEqual(['2026-11-15'])
  })

  it('also stops the read for a synced record that got no price', () => {
    const reward = { ...coin, id: 'r1', type: TransactionType.Staking, price: 0, importSource: ImportSource.COINBASE_SYNC }
    expect(from(null, { transactions: [reward] })).toEqual(['2016-03-01'])
    expect(from('2026-11-20', { transactions: [reward] })).toEqual(['2026-11-23'])
  })

  it('stops the read of a stock that was sold and is no longer listed', () => {
    const sold = (priceGaps?: VaultPayload['priceGaps']) =>
      symbols(stockPayload([buy(10, 100, '2026-07-01'), sell(10, 120, '2026-09-01')], { priceHistory: { ABCD: daily('2026-07-01', '2026-08-10') }, priceGaps }))
    expect(sold()).toEqual(['ABCD'])
    expect(sold({ ABCD: { from: '2026-08-10', askedOn: '2026-11-20' } })).toEqual([])
  })
})

describe('planPrices: metals', () => {
  const gold = (closedOn: string | null = null) =>
    otherAsset({
      id: 'm1',
      displayName: 'Sample coins',
      kind: AssetKind.PreciousMetals,
      valuationMode: ValuationMode.Calculated,
      closedOn,
      metal: { metal: Metal.Gold, weight: 1, unit: WeightUnit.TroyOunce, purityPct: 100 },
    })

  it('reads one year the first time, and later from a week before the last saved close', () => {
    expect(plan(cryptoPayload({ assets: [gold()] })).needs).toEqual([
      { kind: 'metal', symbol: 'GC=F', name: 'Gold', from: '2025-12-01', hole: null, held: true, live: false },
    ])

    const saved = cryptoPayload({ assets: [gold()], priceHistory: { 'GC=F': [{ date: '2026-12-02', close: 2000 }] } })
    // Yahoo dates a futures session in UTC, so the last close can be dated tomorrow.
    expect(plan(saved).needs[0]!.from).toBe('2026-11-24')
  })

  it('does not read a metal that is no longer held', () => {
    expect(symbols(cryptoPayload({ assets: [gold('2026-01-01')] }))).toEqual([])
  })
})

describe('rangeFrom', () => {
  it('gives the shortest Yahoo range that surely holds the day', () => {
    const cases: Array<[number, string]> = [
      [0, '1mo'],
      [25, '1mo'],
      [26, '3mo'],
      [85, '3mo'],
      [86, '6mo'],
      [175, '6mo'],
      [176, '1y'],
      [360, '1y'],
      [361, '2y'],
      [725, '2y'],
      [726, '5y'],
      [1820, '5y'],
      [1821, '10y'],
    ]
    for (const [days, range] of cases) expect(rangeFrom(addDays(TODAY, -days), TODAY), `${days} days`).toBe(range)
  })
})
