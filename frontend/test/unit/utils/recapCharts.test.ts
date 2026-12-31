import { describe, expect, it } from 'vitest'
import type { RecapYear } from '~/utils/recap'
import { groupColor, layoutGrowth, layoutLine, layoutOwned, recapFileName, recapSentences, recapTitles } from '~/utils/recapCharts'

const years = (...pcts: Array<number | null>): RecapYear[] => pcts.map((growthPct, i) => ({ year: 2027 - pcts.length + i, growthPct }))

const topOf = (path: string): number => Number(/^M[\d.]+,[\d.]+V([\d.]+)/.exec(path)![1])

describe('layoutGrowth', () => {
  it('puts a year below 0 under the baseline in red, and its label under the bar', () => {
    const { bars, baseline } = layoutGrowth(years(12, -8, 13), 2026, 440)
    expect(bars.map(({ color }) => color)).toEqual(['var(--color-accent)', 'var(--color-signal-red)', 'var(--color-accent)'])
    expect(topOf(bars[0]!.path!)).toBeLessThan(baseline)
    expect(topOf(bars[1]!.path!)).toBeGreaterThan(baseline)
    expect(bars[1]!.labelY).toBeGreaterThan(baseline)
    expect(bars.map(({ isChosen }) => isChosen)).toEqual([false, false, true])
  })

  it('keeps the place of a year with no percentage, with a dash', () => {
    const { bars, stops } = layoutGrowth(years(null, 20), 2026, 440)
    expect(bars[0]).toMatchObject({ year: 2025, label: '—', path: null })
    expect(stops[0]).toMatchObject({ title: '2025', value: 'No percentage' })
    expect(layoutGrowth(years(null), 2026, 440).bars[0]).toMatchObject({ label: '—', path: null })
  })

  it.each([280, 480])('gives each of 15 years a label that fits its place at %d px', (width) => {
    const { bars, slot, valueStyle, yearStyle, height } = layoutGrowth(years(...Array.from({ length: 15 }, (_, i) => (i % 4 === 3 ? -120 : 1234))), 2026, width)
    const widthOf = (text: string, { size, isRotated }: typeof valueStyle) => (isRotated ? size : text.length * size * 0.6)
    for (const bar of bars) {
      expect(widthOf(bar.label, valueStyle)).toBeLessThanOrEqual(slot)
      expect(widthOf('2026', yearStyle)).toBeLessThanOrEqual(slot)
      const length = valueStyle.isRotated ? bar.label.length * 6 : valueStyle.size
      expect(bar.isLabelBelow ? height - bar.labelY : bar.labelY - length).toBeGreaterThan(-0.01)
    }
  })

  it('finds the year at a place', () => {
    const { indexAt } = layoutGrowth(years(1, 2, 3, 4), 2026, 400)
    expect([-5, 10, 150, 399, 450].map((x) => indexAt(x, 0))).toEqual([0, 0, 1, 3, 3])
  })
})

describe('layoutLine', () => {
  const line = [
    { date: '2025-12-31', pct: 0 },
    { date: '2026-04-01', pct: -5 },
    { date: '2026-07-01', pct: 13.4 },
  ]

  it('ends at the last day with the growth of the year, and leaves the months to come empty', () => {
    const layout = layoutLine({ year: 2026, line, growthPct: 13 }, 440)
    expect(layout.end!.label).toBe('+13%')
    expect(layout.end!.x / layout.right).toBeCloseTo(0.5, 1)
    expect(layout.stops.map(({ title, value }) => `${title} ${value}`)).toEqual(['December 31 0%', 'April 1 −5%', 'July 1 +13%'])
    expect(layout.stops[1]!.y).toBeGreaterThan(layout.baseline)
    expect(layout.indexAt(layout.right, 0)).toBe(2)
  })

  it('has room for the end label at the end of a year', () => {
    const layout = layoutLine(
      {
        year: 2025,
        line: [
          { date: '2024-12-31', pct: 0 },
          { date: '2025-12-31', pct: 1234 },
        ],
        growthPct: 1234,
      },
      280,
    )
    expect(layout.end!.x + 11 + '+1,234%'.length * 14 * 0.6).toBeLessThanOrEqual(280)
  })

  it('has no line for a year with no percentage', () => {
    expect(layoutLine({ year: 2025, line: [], growthPct: null }, 440)).toMatchObject({ path: '', end: null, stops: [] })
  })
})

describe('layoutOwned', () => {
  const groups = [
    { key: 'us-stocks', label: 'US stocks', pct: 60 },
    { key: 'cash', label: 'Cash', pct: 39.7 },
    { key: 'other', label: 'Other', pct: 0.3 },
  ]

  it('gives a group the same color whatever its place, and grays to the last two', () => {
    const colors = layoutOwned(groups, 440).rows.map(({ color }) => color)
    const reversed = layoutOwned([...groups].reverse(), 440).rows.map(({ color }) => color)
    expect(reversed.reverse()).toEqual(colors)
    const chartColors = ['us-stocks', 'intl-stocks', 'bonds', 'cash', 'real-estate', 'crypto', 'private-companies', 'commodities'].map(groupColor)
    expect([...chartColors].sort()).toEqual(Array.from({ length: 8 }, (_, i) => `var(--chart-${i})`))
    expect(groupColor('other')).toBe('var(--chart-others)')
    expect(new Set([...chartColors, groupColor('other'), groupColor('unclassified')]).size).toBe(10)
    expect(groupColor('investments')).toBe(groupColor('us-stocks'))
  })

  it('finds the group from the ring and from the list', () => {
    const layout = layoutOwned(groups, 440)
    layout.rows.forEach((row, i) => {
      expect(layout.indexAt(layout.stops[i]!.x, layout.stops[i]!.y)).toBe(i)
      expect(layout.indexAt(layout.listLeft + 20, row.y)).toBe(i)
    })
    expect(layout.indexAt(66, layout.height / 2)).toBe(-1)
    expect(layout.rows.map(({ value }) => value)).toEqual(['60%', '40%', '<1%'])
  })

  it('draws a whole ring for one group, and nothing for none', () => {
    expect(layoutOwned([{ key: 'cash', label: 'Cash', pct: 100 }], 440).rows[0]!.path).not.toMatch(/NaN/)
    expect(layoutOwned([], 440)).toMatchObject({ rows: [], stops: [] })
  })

  it('fits 10 groups in the height that is left', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ key: `g${i}`, label: `Group ${i}`, pct: 10 }))
    expect(layoutOwned(many, 480, 170).height).toBeLessThanOrEqual(170)
  })
})

describe('the words', () => {
  it('names the day of the current year and the end of a past one', () => {
    expect(recapTitles({ year: 2026, endsOn: '2026-12-30' })).toEqual({
      growth: 'Net worth growth by year',
      year: 'During 2026, since January 1',
      owned: 'What I own, on December 30, 2026',
    })
    expect(recapTitles({ year: 2025, endsOn: '2025-12-31' }).owned).toBe('What I own, at the end of 2025')
  })

  it('has a sentence for each year, month and group', () => {
    const line = ['2025-12-31', '2026-01-07', '2026-01-28', '2026-02-04'].map((date, i) => ({ date, pct: i }))
    expect(recapSentences({ years: years(null, 13), line, owned: [{ key: 'cash', label: 'Cash', pct: 0.2 }] })).toEqual({
      growth: ['2025: no percentage', '2026: +13%'],
      year: ['January 28: +2%', 'February 4: +3%'],
      owned: ['Cash: <1%'],
    })
  })

  it('names the files', () => {
    expect((['all', 'growth', 'year', 'owned'] as const).map((part) => recapFileName(2026, part))).toEqual([
      'ifolio-recap-2026.png',
      'ifolio-recap-2026-growth.png',
      'ifolio-recap-2026-year.png',
      'ifolio-recap-2026-owned.png',
    ])
  })
})
