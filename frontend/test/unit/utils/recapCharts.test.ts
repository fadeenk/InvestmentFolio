import { describe, expect, it } from 'vitest'
import type { RecapYear } from '~/utils/recap'
import { groupColor, layoutLine, layoutOwned, layoutWorth, recapFileName, recapSentences, recapTitles } from '~/utils/recapCharts'
import { CLASS_ORDER } from '~/utils/fundTables'
import { colorDistance, themeColor } from '../../helpers/themeColors'

const years = (...bars: Array<[number | null, number]>): RecapYear[] =>
  bars.map(([growthPct, height], i) => ({ year: 2027 - bars.length + i, growthPct, height }))

const topOf = (path: string): number => Number(/^M[\d.]+,[\d.]+V([\d.]+)/.exec(path)![1])

describe('layoutWorth', () => {
  const heightOf = (path: string, baseline: number): number => baseline - Number(/ [\d.]+,([\d.]+)H/.exec(path)![1])

  it('has the Net worth as the height of a bar from 0, and the change as its label', () => {
    const { bars, baseline, stops } = layoutWorth(years([100, 0.5], [100, 1], [-25, 0.75]), 2026, 440)
    const [first, tallest, last] = bars.map(({ path }) => heightOf(path!, baseline))
    expect(first! / tallest!).toBeCloseTo(0.5, 2)
    expect(last! / tallest!).toBeCloseTo(0.75, 2)
    expect(bars.map(({ label }) => label)).toEqual(['+100%', '+100%', '−25%'])
    expect(new Set(bars.map(({ color }) => color))).toEqual(new Set(['var(--color-accent)']))
    expect(bars.every(({ labelY }) => labelY < baseline)).toBe(true)
    expect(bars.map(({ isChosen }) => isChosen)).toEqual([false, false, true])
    expect(stops.at(-1)).toMatchObject({ title: '2026 against 2025', value: '−25%' })
  })

  it('puts a Net worth below 0 under the baseline in red, and its label under the bar', () => {
    const { bars, baseline } = layoutWorth(years([12, 0.4], [-300, -1], [null, 0.2]), 2026, 440)
    expect(bars.map(({ color }) => color)).toEqual(['var(--color-accent)', 'var(--color-signal-red)', 'var(--color-accent)'])
    expect(topOf(bars[0]!.path!)).toBeLessThan(baseline)
    expect(topOf(bars[1]!.path!)).toBeGreaterThan(baseline)
    expect(bars[1]!.labelY).toBeGreaterThan(baseline)
    expect(bars.map(({ isLabelBelow }) => isLabelBelow)).toEqual([false, true, false])
  })

  it('keeps the bar of a year with no percentage, with a dash', () => {
    const { bars, stops } = layoutWorth(years([null, 0.5], [20, 1]), 2026, 440)
    expect(bars[0]).toMatchObject({ year: 2025, label: '—' })
    expect(bars[0]!.path).not.toBeNull()
    expect(stops[0]).toMatchObject({ title: '2025', value: 'No percentage' })
  })

  it('has no bar for a Net worth of 0', () => {
    expect(layoutWorth(years([null, 0]), 2026, 440).bars[0]).toMatchObject({ label: '—', path: null })
  })

  it.each([140, 280, 480])('gives each of 7 years a label that fits its place at %d px', (width) => {
    const seven = Array.from({ length: 7 }, (_, i): [number, number] => (i % 4 === 3 ? [-120, -0.3] : [12_345, 1]))
    const { bars, slot, valueStyle, yearStyle, height } = layoutWorth(years(...seven), 2026, width)
    const widthOf = (text: string, { size, isRotated }: typeof valueStyle) => (isRotated ? size : text.length * size * 0.6)
    for (const bar of bars) {
      expect(widthOf(bar.label, valueStyle)).toBeLessThanOrEqual(slot)
      expect(widthOf('2026', yearStyle)).toBeLessThanOrEqual(slot)
      const length = valueStyle.isRotated ? bar.label.length * 6 : valueStyle.size
      expect(bar.isLabelBelow ? height - bar.labelY : bar.labelY - length).toBeGreaterThan(-0.01)
    }
  })

  it('finds the year at a place', () => {
    const { indexAt } = layoutWorth(years([1, 0.7], [2, 0.8], [3, 0.9], [4, 1]), 2026, 400)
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
    expect(groupColor('other')).toBe('var(--chart-others)')
    expect(new Set(CLASS_ORDER.map(groupColor)).size).toBe(CLASS_ORDER.length)
    expect(groupColor('investments')).toBe(groupColor('us-stocks'))
  })

  it.each(['light', 'dark'] as const)('has no two groups that look alike in one pie, %s', (theme) => {
    const colors = CLASS_ORDER.map((key) => ({ key, color: themeColor(groupColor(key), theme) }))
    const pairs = colors.flatMap((a, i) => colors.slice(i + 1).map((b) => ({ pair: `${a.key} / ${b.key}`, distance: colorDistance(a.color, b.color) })))
    expect(pairs).toHaveLength(45)
    expect(pairs.filter(({ distance }) => distance < 12)).toEqual([])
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
      worth: 'Net worth by year, and the change from the year before',
      year: 'During 2026, since January 1',
      owned: 'What I own, on December 30, 2026',
    })
    expect(recapTitles({ year: 2025, endsOn: '2025-12-31' }).owned).toBe('What I own, at the end of 2025')
  })

  it('has a sentence for each year, month and group', () => {
    const line = ['2025-12-31', '2026-01-07', '2026-01-28', '2026-02-04'].map((date, i) => ({ date, pct: i }))
    const bars = years([null, 0], [null, -0.2], [null, 0.004], [13, 1])
    expect(recapSentences({ years: bars, line, owned: [{ key: 'cash', label: 'Cash', pct: 0.2 }] })).toEqual({
      worth: [
        '2023: no percentage, Net worth at 0',
        '2024: no percentage, Net worth below 0',
        '2025: no percentage, Net worth at <1% of the tallest bar',
        '2026: +13% against 2025, Net worth at 100% of the tallest bar',
      ],
      year: ['January 28: +2%', 'February 4: +3%'],
      owned: ['Cash: <1%'],
    })
  })

  it('names the files', () => {
    expect((['all', 'worth', 'year', 'owned'] as const).map((part) => recapFileName(2026, part))).toEqual([
      'ifolio-recap-2026.png',
      'ifolio-recap-2026-net-worth.png',
      'ifolio-recap-2026-year.png',
      'ifolio-recap-2026-owned.png',
    ])
  })
})
