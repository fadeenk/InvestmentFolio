import { TransactionType } from '~/types/enums'
import { cashNote } from '~/utils/cashNote'
import { billBuy, buy, deposit, sell, stockAccount, stockTx } from '../../helpers/stock'

const NOT_SETTLED = 'Includes purchases that have not settled'
const MISSING = 'Cash is below 0. A record may be missing.'

const account = (cashBalance: number) => stockAccount('acc1', { cashBalance })
const newest = stockTx({ type: TransactionType.Dividend, price: 5, date: '2026-06-30' })

describe('cashNote', () => {
  it('says nothing when the cash is 0 or more', () => {
    expect(cashNote(account(0), [buy(10, 100, '2026-06-30')])).toBeNull()
    expect(cashNote(account(12.5), [buy(10, 100, '2026-06-30')])).toBeNull()
  })

  it('names purchases of the last 7 days that cover the gap', () => {
    expect(cashNote(account(-900), [buy(10, 100, '2026-06-23'), newest])).toBe(NOT_SETTLED)
    expect(cashNote(account(-900), [billBuy(1000, 0.97, '2026-06-30')])).toBe(NOT_SETTLED)
  })

  it('counts a purchase that is exactly as large as the gap, with its fee', () => {
    expect(cashNote(account(-1000), [buy(10, 100, '2026-06-25'), newest])).toBe(NOT_SETTLED)
    expect(cashNote(account(-1001), [buy(10, 100, '2026-06-25', { fees: 1 }), newest])).toBe(NOT_SETTLED)
    expect(cashNote(account(-30.3), [buy(3, 10.1, '2026-06-25'), newest])).toBe(NOT_SETTLED)
  })

  it('adds the purchases up', () => {
    expect(cashNote(account(-900), [buy(5, 100, '2026-06-24'), buy(5, 100, '2026-06-25'), newest])).toBe(NOT_SETTLED)
  })

  it('says a record may be missing when the purchases are older or too small', () => {
    expect(cashNote(account(-900), [buy(10, 100, '2026-06-22'), newest])).toBe(MISSING)
    expect(cashNote(account(-900), [buy(8, 100, '2026-06-25'), newest])).toBe(MISSING)
    expect(cashNote(account(-900), [])).toBe(MISSING)
  })

  it('counts only the records after the reading in effect', () => {
    const readings = [
      { date: '2026-06-24', amount: 100 },
      { date: '2026-07-20', amount: 0 },
    ]
    const read = stockAccount('acc1', { cashBalance: -900, cashReadings: readings })
    expect(cashNote(read, [buy(10, 100, '2026-06-25'), newest], '2026-06-30')).toBe(NOT_SETTLED)
    expect(cashNote(read, [buy(10, 100, '2026-06-24'), newest], '2026-06-30')).toBe(MISSING)
    expect(cashNote(read, [buy(10, 100, '2026-06-20'), buy(1, 100, '2026-06-25'), newest], '2026-06-30')).toBe(MISSING)
    expect(cashNote(read, [buy(10, 100, '2026-06-25'), newest], '2026-07-20')).toBe(MISSING)
  })

  it('counts only purchases of the account itself', () => {
    const others = [buy(10, 100, '2026-06-30', { accountId: 'acc2' }), sell(10, 100, '2026-06-30'), deposit(5000, '2026-06-30')]
    expect(cashNote(account(-900), others)).toBe(MISSING)
  })

  it('counts the days from the newest record of the account, not of another account', () => {
    const later = deposit(5, '2026-08-01', { accountId: 'acc2' })
    expect(cashNote(account(-900), [buy(10, 100, '2026-06-25'), newest, later])).toBe(NOT_SETTLED)
  })
})
