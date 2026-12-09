import { describe, expect, it } from 'vitest'
import { AssetKind, ValuationMode } from '~/types/enums'
import type { Asset, Debt, Valuation } from '~/types/vault'
import { buildNetWorthSeries } from '~/utils/netWorth'
import type { NetWorthInput } from '~/utils/netWorth'
import { buildNetWorthChange, formatChangeCurrency, formatChangePercent, nearestDate, presetRange, shortDate } from '~/utils/netWorthChange'

const TODAY = '2025-07-01'

function other(id: string, kind: AssetKind, displayName: string, extra: Partial<Asset> = {}): Asset {
  return {
    id,
    kind,
    displayName,
    ownerId: 'o1',
    sharePct: 100,
    investable: false,
    valuationMode: ValuationMode.Typed,
    currency: 'USD',
    closedOn: null,
    notes: '',
    ...extra,
  } as Asset
}

function debt(id: string, displayName: string, extra: Partial<Debt> = {}): Debt {
  return { id, displayName, ownerId: 'o1', sharePct: 100, linkedAssetId: null, interestRatePct: null, closedOn: null, notes: '', ...extra }
}

function val(itemId: string, date: string, value: number): Valuation {
  return { id: `${itemId}-${date}`, itemId, date, value }
}

/** Made-up sample: a house at 75% Share, a rental, a closed item, an unvested item, a Debt and an item that starts late. */
function sample(): NetWorthInput {
  return {
    owners: [{ id: 'o1', name: 'Me' }],
    assets: [
      other('house', AssetKind.Property, 'Main house', { sharePct: 75 }),
      other('rental', AssetKind.Property, 'Rental flat', { investable: true }),
      other('startup', AssetKind.PrivateInvestment, 'Closed startup', { investable: true, closedOn: '2025-06-20' }),
      other('unvested', AssetKind.UnvestedStock, 'Unvested shares'),
      other('late', AssetKind.Vehicle, 'Late car'),
    ],
    debts: [debt('mortgage', 'Mortgage', { linkedAssetId: 'house' })],
    valuations: [
      val('house', '2025-01-01', 400000),
      val('house', '2025-06-01', 500000),
      val('rental', '2025-01-01', 200000),
      val('startup', '2025-01-01', 10000),
      val('unvested', '2025-01-01', 20000),
      val('unvested', '2025-06-20', 50000),
      val('late', '2025-06-25', 8000),
      val('mortgage', '2025-01-01', 320000),
      val('mortgage', '2025-06-01', 300000),
    ],
  }
}

describe('presetRange', () => {
  it('counts back from today', () => {
    expect(presetRange('2w', TODAY, '2025-01-01')).toEqual({ from: '2025-06-17', to: TODAY })
    expect(presetRange('3m', TODAY, '2025-01-01')).toEqual({ from: '2025-04-01', to: TODAY })
    expect(presetRange('1y', TODAY, '2025-01-01')).toEqual({ from: '2024-07-01', to: TODAY })
  })

  it('starts year to date at the end of last year', () => {
    expect(presetRange('ytd', TODAY, '2025-01-01')).toEqual({ from: '2024-12-31', to: TODAY })
  })

  it('starts All at the first data date', () => {
    expect(presetRange('all', TODAY, '2025-01-01')).toEqual({ from: '2025-01-01', to: TODAY })
  })

  it('keeps the day inside a short month', () => {
    expect(presetRange('3m', '2025-05-31', null).from).toBe('2025-02-28')
  })
})

describe('buildNetWorthChange', () => {
  it('compares two dates with Share applied and the Debt counted against Net worth', () => {
    const c = buildNetWorthChange(sample(), { from: '2025-05-15', to: '2025-06-15' }, TODAY)

    expect(c.status).toBe('ok')
    // house 300,000 -> 375,000; mortgage 320,000 -> 300,000
    expect(c.netWorth.before).toBe(300000 + 200000 + 10000 - 320000)
    expect(c.netWorth.after).toBe(375000 + 200000 + 10000 - 300000)
    expect(c.netWorth.change).toBe(95000)
    expect(c.netWorth.pct).toBeCloseTo((95000 / 190000) * 100, 6)
    expect(c.investable.change).toBe(0)
    expect(c.investable.pct).toBe(0)
  })

  it('lists the biggest movers first and shows a Debt that went down as a gain', () => {
    const c = buildNetWorthChange(sample(), { from: '2025-05-15', to: '2025-06-15' }, TODAY)

    expect(c.movers.map((m) => [m.name, m.kindLabel, m.effect])).toEqual([
      ['Main house', 'Property', 75000],
      ['Mortgage', 'Debt', 20000],
    ])
  })

  it('counts a closed item through its change to 0', () => {
    const c = buildNetWorthChange(sample(), { from: '2025-06-10', to: TODAY }, TODAY)

    expect(c.byKey['asset:startup']).toBe(-10000)
    expect(c.movers.find((m) => m.id === 'startup')?.effect).toBe(-10000)
    // Investable assets lose the closed startup.
    expect(c.investable.change).toBe(-10000)
  })

  it('leaves out items under the total, as the totals do', () => {
    const c = buildNetWorthChange(sample(), { from: '2025-06-10', to: TODAY }, TODAY)

    expect(c.movers.some((m) => m.id === 'unvested')).toBe(false)
    expect(c.byKey['asset:unvested']).toBe(30000)
    // 375,000 house + 200,000 rental - 300,000 mortgage, both days: only the startup closing and the late car moved Net worth.
    expect(c.netWorth.change).toBe(-10000 + 8000)
  })

  it('treats an item with no value at the start date as 0 there', () => {
    const c = buildNetWorthChange(sample(), { from: '2025-06-10', to: TODAY }, TODAY)

    expect(c.byKey['asset:late']).toBe(8000)
    expect(c.movers.find((m) => m.id === 'late')).toMatchObject({ kindLabel: 'Vehicle', effect: 8000 })
  })

  it('keeps only the 5 biggest movers', () => {
    const input = sample()
    for (let i = 0; i < 6; i++) {
      input.assets.push(other(`x${i}`, AssetKind.Vehicle, `Car ${i}`))
      input.valuations.push(val(`x${i}`, '2025-06-30', 1000 * (i + 1)))
    }
    const c = buildNetWorthChange(input, { from: '2025-06-20', to: TODAY }, TODAY)

    expect(c.movers).toHaveLength(5)
    expect(c.movers.map((m) => m.name)).toEqual(['Late car', 'Car 5', 'Car 4', 'Car 3', 'Car 2'])
    expect(c.movers.map((m) => Math.abs(m.effect))).toEqual([...c.movers.map((m) => Math.abs(m.effect))].sort((a, b) => b - a))
  })

  it('lists nothing when nothing changed', () => {
    const c = buildNetWorthChange(sample(), { from: '2025-06-02', to: '2025-06-10' }, TODAY)

    expect(c.status).toBe('ok')
    expect(c.netWorth.change).toBe(0)
    expect(c.movers).toEqual([])
    expect(c.byKey).toEqual({})
  })

  it('starts at the first data date when the range starts before it', () => {
    const c = buildNetWorthChange(sample(), { from: '2024-01-01', to: TODAY }, TODAY)

    expect(c.startedBeforeData).toBe(true)
    expect(c.from).toBe('2025-01-01')
    expect(c.earliest).toBe('2025-01-01')
    expect(c.netWorth.before).toBe(300000 + 200000 + 10000 - 320000)
  })

  it('swaps dates given in the wrong order', () => {
    const c = buildNetWorthChange(sample(), { from: '2025-06-15', to: '2025-05-15' }, TODAY)

    expect([c.from, c.to]).toEqual(['2025-05-15', '2025-06-15'])
    expect(c.netWorth.change).toBe(95000)
  })

  it('reports no data for an empty file', () => {
    const empty: NetWorthInput = { owners: [], assets: [], debts: [], valuations: [] }
    const c = buildNetWorthChange(empty, presetRange('2w', TODAY, null), TODAY)

    expect(c.status).toBe('no-data')
    expect(c.earliest).toBeNull()
    expect(c.movers).toEqual([])
  })

  it('reports one date when every value is on the same day', () => {
    const input: NetWorthInput = {
      owners: [{ id: 'o1', name: 'Me' }],
      assets: [other('house', AssetKind.Property, 'House')],
      debts: [],
      valuations: [val('house', TODAY, 100)],
    }
    const c = buildNetWorthChange(input, presetRange('all', TODAY, TODAY), TODAY)

    expect(c.status).toBe('one-date')
    expect(c.earliest).toBe(TODAY)
  })

  it('agrees with the history chart at the two dates', () => {
    const input = sample()
    const range = { from: '2025-05-15', to: '2025-06-15' }
    const c = buildNetWorthChange(input, range, TODAY)
    // maxPoints large enough for one point per day.
    const series = buildNetWorthSeries(input, TODAY, 1000)
    const at = (date: string) => series.find((p) => p.date === date)!

    expect(at(range.to).netWorth - at(range.from).netWorth).toBe(c.netWorth.change)
    expect(at(range.to).investable - at(range.from).investable).toBe(c.investable.change)
  })
})

describe('helpers', () => {
  it('finds the date closest to a timestamp', () => {
    const dates = ['2025-06-01', '2025-06-03', '2025-06-05']
    expect(nearestDate(dates, Date.parse('2025-06-02T20:00:00Z'))).toBe('2025-06-03')
    expect(nearestDate(dates, Date.parse('2020-01-01'))).toBe('2025-06-01')
    expect(nearestDate([], 0)).toBeNull()
  })

  it('formats signed numbers', () => {
    expect(formatChangeCurrency(1234.5)).toBe('+$1,234.50')
    expect(formatChangeCurrency(-5)).toBe('-$5.00')
    expect(formatChangeCurrency(0)).toBe('$0.00')
    expect(formatChangePercent(1.234)).toBe('+1.23%')
    expect(formatChangePercent(-0.5)).toBe('-0.50%')
    expect(formatChangePercent(null)).toBe('—')
  })

  it('formats a short date', () => {
    expect(shortDate('2025-12-08', false)).toBe('Dec 8')
    expect(shortDate('2025-12-08', true)).toBe('Dec 8, 2025')
  })
})
