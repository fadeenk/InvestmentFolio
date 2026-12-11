import { describe, expect, it } from 'vitest'
import { sumBalanceHistories } from '~/utils/portfolioHistory'

/** 2026-06-05 is a Friday, 06-06 a Saturday, 06-07 a Sunday, 06-08 a Monday. */
const stock = {
  closedOn: null,
  balanceHistory: [
    { date: '2026-06-05', balance: 1000 },
    { date: '2026-06-08', balance: 1010 },
    { date: '2026-06-09', balance: 1020 },
  ],
}

const crypto = {
  closedOn: null,
  balanceHistory: [
    { date: '2026-06-05', balance: 200 },
    { date: '2026-06-06', balance: 210 },
    { date: '2026-06-07', balance: 220 },
    { date: '2026-06-08', balance: 230 },
    { date: '2026-06-09', balance: 240 },
  ],
}

describe('sumBalanceHistories', () => {
  it('keeps a weekday-only account in the total on weekend dates', () => {
    const series = sumBalanceHistories([stock, crypto], '0000-01-01')
    expect(series).toEqual([
      { date: '2026-06-05', value: 1200 },
      { date: '2026-06-06', value: 1210 },
      { date: '2026-06-07', value: 1220 },
      { date: '2026-06-08', value: 1240 },
      { date: '2026-06-09', value: 1260 },
    ])
  })

  it('keeps a daily account in the total on dates only a weekly cadence misses', () => {
    const weekly = {
      closedOn: null,
      balanceHistory: [
        { date: '2026-05-01', balance: 500 },
        { date: '2026-05-08', balance: 600 },
      ],
    }
    const weekdays = {
      closedOn: null,
      balanceHistory: [
        { date: '2026-05-04', balance: 100 },
        { date: '2026-05-05', balance: 110 },
        { date: '2026-05-11', balance: 120 },
      ],
    }
    const series = sumBalanceHistories([weekly, weekdays], '0000-01-01')
    expect(series).toEqual([
      { date: '2026-05-01', value: 500 },
      { date: '2026-05-04', value: 600 },
      { date: '2026-05-05', value: 610 },
      { date: '2026-05-08', value: 710 },
      { date: '2026-05-11', value: 720 },
    ])
  })

  it('counts the balance an account had before the cutoff', () => {
    const series = sumBalanceHistories([stock, crypto], '2026-06-07')
    expect(series).toEqual([
      { date: '2026-06-07', value: 1220 },
      { date: '2026-06-08', value: 1240 },
      { date: '2026-06-09', value: 1260 },
    ])
  })

  it('adds an account only from its first point', () => {
    const late = { closedOn: null, balanceHistory: [{ date: '2026-06-08', balance: 50 }] }
    const series = sumBalanceHistories([stock, late], '0000-01-01')
    expect(series.map((p) => p.value)).toEqual([1000, 1060, 1070])
  })

  it('drops a closed account from the date it closed', () => {
    const closed = { closedOn: '2026-06-07', balanceHistory: [{ date: '2026-06-05', balance: 300 }] }
    const series = sumBalanceHistories([stock, closed], '0000-01-01')
    expect(series).toEqual([
      { date: '2026-06-05', value: 1300 },
      { date: '2026-06-08', value: 1010 },
      { date: '2026-06-09', value: 1020 },
    ])
  })

  it('does not change the order of the accounts or the input', () => {
    const before = JSON.stringify([stock, crypto])
    sumBalanceHistories([crypto, stock], '0000-01-01')
    expect(JSON.stringify([stock, crypto])).toBe(before)
  })

  it('returns nothing without history', () => {
    expect(sumBalanceHistories([], '0000-01-01')).toEqual([])
    expect(sumBalanceHistories([{ closedOn: null }], '0000-01-01')).toEqual([])
  })
})
