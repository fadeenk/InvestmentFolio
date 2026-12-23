import { describe, expect, it } from 'vitest'
import { billDueDate, billInterest, isMaturedBill, isTreasuryBill } from '~/utils/treasuryBills'

describe('isTreasuryBill', () => {
  it('knows a bill by the start of its description', () => {
    expect(isTreasuryBill('US TREASURY BILL26 U S T BILL DUE 05/26/26')).toBe(true)
    expect(isTreasuryBill('US TREASURY BILXXX**MATURED**')).toBe(true)
    expect(isTreasuryBill('US TREASURY NOTE 4% DUE 05/15/30')).toBe(false)
    expect(isTreasuryBill('SAMPLE FUND US TREASURY BILLS')).toBe(false)
  })

  it('knows the row of a bill that matured', () => {
    expect(isMaturedBill('US TREASURY BILXXX**MATURED**')).toBe(true)
    expect(isMaturedBill('US TREASURY BILL26 U S T BILL DUE 05/26/26')).toBe(false)
  })
})

describe('billDueDate', () => {
  it.each([
    ['US TREASURY BILL26 U S T BILL DUE 05/26/26', '2026-05-26'],
    ['US TREASURY BILL DUE 5/6/2027', '2027-05-06'],
    ['US TREASURY BILXXX**MATURED**', null],
    ['US TREASURY BILL DUE 13/40/26', null],
    ['US TREASURY BILL DUE 02/31/26', null],
  ])('reads %s', (description, expected) => {
    expect(billDueDate(description)).toBe(expected)
  })
})

describe('billInterest', () => {
  // 10,000 bought at 0.98 on 1 January, due after 200 days.
  const bill = { discount: 200, acquired: '2026-01-01', due: '2026-07-20', matured: false }

  it('is the whole gain at maturity', () => {
    expect(billInterest({ ...bill, gain: 200, sold: '2026-07-20', matured: true })).toBe(200)
    expect(billInterest({ ...bill, gain: 200, sold: '2026-07-20', due: null, matured: true })).toBe(200)
  })

  it('is the discount earned by the day of an early sale, when the gain is higher', () => {
    expect(billInterest({ ...bill, gain: 150, sold: '2026-04-11' })).toBe(100)
  })

  it('is the gain, when the gain is lower than the discount earned', () => {
    expect(billInterest({ ...bill, gain: 50, sold: '2026-04-11' })).toBe(50)
  })

  it('is 0 for a loss, for a sale on the day of the purchase, and for a bill with no due date', () => {
    expect(billInterest({ ...bill, gain: -100, sold: '2026-04-11' })).toBe(0)
    expect(billInterest({ ...bill, gain: 10, sold: '2026-01-01' })).toBe(0)
    expect(billInterest({ ...bill, gain: 150, sold: '2026-04-11', due: null })).toBe(0)
  })

  it('is 0 for an early sale of a bill bought above its face value', () => {
    expect(billInterest({ ...bill, discount: -5, gain: 20, sold: '2026-04-11' })).toBe(0)
  })
})
