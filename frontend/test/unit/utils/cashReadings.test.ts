import { describe, expect, it } from 'vitest'
import { AssetKind, TransactionType, ValuationMode } from '~/types/enums'
import type { CashReading } from '~/types/vault'
import { cashMovements, cashReadingOn, createCashReader, hasCashReadings, withCashReading } from '~/utils/cashReadings'
import { cryptoAccount, cryptoTx } from '../../helpers/crypto'
import { buy, deposit, dividend, stockAccount } from '../../helpers/stock'

const TODAY = '2026-06-30'

describe('createCashReader', () => {
  const movements = [
    { day: '2026-06-01', delta: 1000 },
    { day: '2026-06-10', delta: -400 },
    { day: '2026-06-17', delta: 50 },
  ]

  it('adds up the records when nobody gave the cash', () => {
    const cashOn = createCashReader(undefined, movements)
    expect(['2026-05-31', '2026-06-01', '2026-06-09', '2026-06-10', '2026-06-30'].map(cashOn)).toEqual([0, 1000, 1000, 600, 650])
  })

  it('takes the reading at the end of its day, and lets only later records move it', () => {
    const cashOn = createCashReader([{ date: '2026-06-10', amount: 2000 }], movements)
    expect(cashOn('2026-06-09')).toBe(1000)
    expect(cashOn('2026-06-10')).toBe(2000)
    expect(cashOn('2026-06-16')).toBe(2000)
    expect(cashOn('2026-06-17')).toBe(2050)
  })

  it('keeps an older reading for the days before a newer one', () => {
    const readings = [
      { date: '2026-06-05', amount: 300 },
      { date: '2026-06-20', amount: 10 },
    ]
    const cashOn = createCashReader(readings, movements)
    expect(['2026-06-04', '2026-06-05', '2026-06-10', '2026-06-19', '2026-06-20', '2026-06-30'].map(cashOn)).toEqual([1000, 300, -100, -50, 10, 10])
  })

  it('reads the records in any order, and keeps cents exact', () => {
    const cashOn = createCashReader(
      [{ date: '2026-06-02', amount: 0.1 }],
      [
        { day: '2026-06-04', delta: 0.2 },
        { day: '2026-06-01', delta: 5 },
      ],
    )
    expect(cashOn('2026-06-04')).toBe(0.3)
    expect(cashOn('2026-06-03')).toBe(0.1)
  })
})

describe('cashReadingOn', () => {
  const account = stockAccount('acc1', {
    cashReadings: [
      { date: '2026-06-05', amount: 300 },
      { date: '2026-06-20', amount: 10 },
    ],
  })

  it('finds the newest reading on or before a day', () => {
    expect(cashReadingOn(account, '2026-06-04')).toBeUndefined()
    expect(cashReadingOn(account, '2026-06-19')).toEqual({ date: '2026-06-05', amount: 300 })
    expect(cashReadingOn(account, '2026-06-20')).toEqual({ date: '2026-06-20', amount: 10 })
  })
})

describe('withCashReading', () => {
  it('keeps one reading for each day, oldest first, and leaves the list it got alone', () => {
    const readings: CashReading[] = [{ date: '2026-06-20', amount: 10 }]
    const more = withCashReading(readings, { date: '2026-06-05', amount: 300 })
    expect(more).toEqual([
      { date: '2026-06-05', amount: 300 },
      { date: '2026-06-20', amount: 10 },
    ])
    expect(withCashReading(more, { date: '2026-06-20', amount: 25 })).toEqual([
      { date: '2026-06-05', amount: 300 },
      { date: '2026-06-20', amount: 25 },
    ])
    expect(readings).toEqual([{ date: '2026-06-20', amount: 10 }])
    expect(withCashReading(undefined, { date: '2026-06-20', amount: 1 })).toEqual([{ date: '2026-06-20', amount: 1 }])
  })
})

describe('hasCashReadings', () => {
  it('is for calculated investment and crypto accounts', () => {
    expect(hasCashReadings(stockAccount())).toBe(true)
    expect(hasCashReadings(cryptoAccount('w1', 'Sample wallet'))).toBe(true)
    expect(hasCashReadings(stockAccount('acc1', { valuationMode: ValuationMode.Typed }))).toBe(false)
    expect(hasCashReadings(stockAccount('acc1', { kind: AssetKind.Cash }))).toBe(false)
  })
})

describe('cashMovements', () => {
  it('takes the records of one investment account', () => {
    const records = [deposit(1000, '2026-06-01'), buy(4, 100, '2026-06-10'), dividend(50, '2026-06-17'), deposit(9, '2026-06-02', { accountId: 'acc2' })]
    expect(cashMovements(stockAccount(), records, TODAY)).toEqual([
      { day: '2026-06-01', delta: 1000 },
      { day: '2026-06-10', delta: -400 },
      { day: '2026-06-17', delta: 50 },
    ])
  })

  it('takes the records of a cash account too: its value can be calculated from them', () => {
    expect(cashMovements(stockAccount('acc1', { kind: AssetKind.Cash }), [deposit(9, '2026-06-02')], TODAY)).toEqual([{ day: '2026-06-02', delta: 9 }])
  })

  it('has none for a crypto account: the records of an exchange do not say what happened to the USD', () => {
    const record = cryptoTx({ accountId: 'w1', type: TransactionType.Buy, symbol: 'BTC', quantity: 1, price: 100, date: '2026-06-01T12:00:00' })
    expect(cashMovements(cryptoAccount('w1', 'Sample wallet'), [record], TODAY)).toEqual([])
  })
})
