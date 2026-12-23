import { describe, expect, it } from 'vitest'
import { ImportSource, TransactionType } from '~/types/enums'
import { newRows } from '~/utils/importMatch'
import { billBuy, billSell, buy, deposit, sharesIn, sharesOut } from '../../helpers/stock'

const row = () => buy(5, 10, '2026-03-02')

describe('newRows', () => {
  it('keeps every identical row of a file that the account does not have', () => {
    expect(newRows([], [row(), row()])).toHaveLength(2)
  })

  it('adds one row when the file holds it 2 times and the account has it once', () => {
    expect(newRows([row()], [row(), row()])).toHaveLength(1)
  })

  it('adds nothing when the account has as many of the row as the file', () => {
    expect(newRows([row(), row()], [row(), row()])).toEqual([])
  })

  it('adds nothing when the account has more of the row than the file', () => {
    expect(newRows([row(), row(), row()], [row(), row()])).toEqual([])
  })

  it('does not compare a row with a record that the user typed', () => {
    expect(newRows([buy(5, 10, '2026-03-02', { importSource: ImportSource.MANUAL })], [row()])).toHaveLength(1)
  })

  it('keeps the same row of another account', () => {
    expect(newRows([row()], [buy(5, 10, '2026-03-02', { accountId: 'acc2' })])).toHaveLength(1)
  })

  it('keeps a row that differs only in its symbol', () => {
    expect(newRows([row()], [buy(5, 10, '2026-03-02', { symbol: 'WXYZ' })])).toHaveLength(1)
  })

  it('compares a row that has a source id by that id only', () => {
    const saved = buy(5, 10, '2026-03-02', { externalId: 'x1' })
    const incoming = [buy(5, 10, '2026-03-02', { externalId: 'x1' }), buy(5, 10, '2026-03-02', { externalId: 'x2' })]
    expect(newRows([saved], incoming).map((t) => t.externalId)).toEqual(['x2'])
  })

  it('keeps the order of the file', () => {
    const rows = [deposit(100, '2026-03-01'), row(), deposit(200, '2026-03-03')]
    expect(newRows([row()], rows).map((t) => t.price)).toEqual([100, 200])
  })
})

describe('newRows: security transfers', () => {
  it('knows a saved transfer whatever the user answered or typed', () => {
    const row = [sharesIn(10, '2026-03-02')]
    expect(newRows([sharesIn(10, '2026-03-02', { sameShares: true })], row)).toEqual([])
    expect(newRows([sharesIn(10, '2026-03-02', { sameShares: false, costBasis: 900, acquiredOn: '2020-01-01' })], row)).toEqual([])
  })

  it('knows shares that left, also when an older build saved them as arrived', () => {
    const row = [sharesOut(10, '2026-03-02')]
    expect(newRows([sharesIn(-10, '2026-03-02')], row)).toEqual([])
    expect(newRows([sharesOut(10, '2026-03-02')], row)).toEqual([])
  })

  it('keeps shares that left beside the same number of shares that arrived', () => {
    expect(newRows([sharesIn(10, '2026-03-02')], [sharesIn(10, '2026-03-02'), sharesOut(10, '2026-03-02')])).toHaveLength(1)
  })

  it('keeps a transfer beside a purchase of as many shares on the same day', () => {
    expect(newRows([buy(10, 100, '2026-03-02')], [sharesIn(10, '2026-03-02')])).toHaveLength(1)
  })

  it('knows a cash-only row that an older build saved as a Buy with no quantity', () => {
    const cash = (type: TransactionType, price: number) => deposit(price, '2026-03-02', { type })
    expect(newRows([cash(TransactionType.Buy, 500)], [cash(TransactionType.TRANSFER_IN, 500)])).toEqual([])
    expect(newRows([cash(TransactionType.Buy, -500)], [cash(TransactionType.TRANSFER_OUT, 500)])).toEqual([])
    expect(newRows([cash(TransactionType.Buy, -500)], [cash(TransactionType.TRANSFER_IN, 500)])).toHaveLength(1)
  })
})

describe('newRows: T-bills', () => {
  it.each([
    ['per $100', 98],
    ['per $1', 0.98],
    ['wrong by a factor of 100', 0.0098],
    ['from another rounding', 0.98004],
  ])('knows a bill whose price was saved %s', (_name, price) => {
    expect(newRows([billBuy(10000, price, '2026-03-02')], [billBuy(10000, 0.98, '2026-03-02')])).toEqual([])
  })

  it('keeps 2 bills of one day with the same quantity and another price', () => {
    const rows = [billBuy(10000, 0.98, '2026-03-02'), billBuy(10000, 0.985, '2026-03-02')]
    expect(newRows([], rows)).toHaveLength(2)
    expect(newRows([rows[1]!], rows).map((t) => t.price)).toEqual([0.98])
    expect(newRows([billBuy(10000, 98, '2026-03-02'), billBuy(10000, 98.5, '2026-03-02')], rows)).toEqual([])
  })

  it('does not take a purchase for a sale, or another security for a bill', () => {
    expect(newRows([billBuy(10000, 0.98, '2026-03-02')], [billSell(10000, 0.98, '2026-03-02')])).toHaveLength(1)
    expect(newRows([buy(10, 98, '2026-03-02')], [buy(10, 0.98, '2026-03-02')])).toHaveLength(1)
  })
})
