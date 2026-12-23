import { describe, expect, it } from 'vitest'
import { BASELINE, layoutYearBars, shortCurrency } from '~/utils/yearBars'
import type { YearBars } from '~/utils/yearBars'

/** One bar for each total, in 2 parts, up to 2026. */
function chart(totals: number[]): YearBars {
  return {
    hasLegend: true,
    series: [
      { label: 'Lower', color: 'red' },
      { label: 'Upper', color: 'blue' },
    ],
    years: totals.map((total, i) => ({ year: 2027 - totals.length + i, total, parts: [total * 0.75, total * 0.25], box: [] })),
  }
}

const many = (count: number, total = 1234) => chart(Array.from({ length: count }, () => total))

describe('shortCurrency', () => {
  it.each([
    [0, '$0'],
    [0.31, '$0.31'],
    [64.3, '$64'],
    [316.4, '$316'],
    [999.6, '$1K'],
    [1234, '$1.23K'],
    [12_345, '$12.3K'],
    [2_500_000, '$2.5M'],
  ])('writes %d as %s', (value, text) => {
    expect(shortCurrency(value)).toBe(text)
  })
})

describe('layoutYearBars', () => {
  it.each([
    [0.31, ['$0', '$0.10', '$0.20', '$0.30', '$0.40']],
    [90, ['$0', '$25', '$50', '$75', '$100']],
    [1000, ['$0', '$250', '$500', '$750', '$1K']],
    [2740, ['$0', '$1K', '$2K', '$3K']],
    [17_000, ['$0', '$5K', '$10K', '$15K', '$20K']],
  ])('has round amounts on the axis for %d', (total, labels) => {
    expect(layoutYearBars(chart([total]), 600).ticks.map((tick) => tick.label)).toEqual(labels)
  })

  it('shows all totals when they fit, and none when they do not', () => {
    const totalsAt = (count: number, width: number) => layoutYearBars(many(count), width).years.map((year) => year.totalLabel?.text ?? null)
    expect(totalsAt(10, 580)).toEqual(Array(10).fill('$1.23K'))
    expect(totalsAt(10, 300)).toEqual(Array(10).fill(null))
  })

  it('keeps every year at 30 years on a phone, with thin bars and fewer labels', () => {
    const { slot, years, left, right } = layoutYearBars(many(30), 300)
    expect(years).toHaveLength(30)
    expect(years.every((year) => year.shapes.length === 2)).toBe(true)
    expect(slot).toBeCloseTo((right - left) / 30, 6)
    const labelled = years.filter((year) => year.hasYearLabel)
    expect(labelled.at(-1)!.year).toBe(2026)
    expect(labelled.length).toBeGreaterThan(3)
    for (const [i, year] of labelled.slice(1).entries()) expect(year.center - labelled[i]!.center).toBeGreaterThanOrEqual(30)
  })

  it('leaves a gap between the parts of a bar, and draws no part for 0', () => {
    const data = chart([100])
    expect(layoutYearBars(data, 600).years[0]!.shapes.map((shape) => shape.color)).toEqual(['red', 'blue'])
    data.years[0]!.parts = [0, 100]
    const [shape] = layoutYearBars(data, 600).years[0]!.shapes
    expect(shape!.color).toBe('blue')
    expect(shape!.path).toContain(`,${BASELINE}v`)
  })

  it('leaves out a part that is too thin to see, but always shows a bar for a year with income', () => {
    const data = chart([10_000, 1])
    data.years[0]!.parts = [9999, 1]
    expect(layoutYearBars(data, 600).years.map((year) => year.shapes.map((shape) => shape.color))).toEqual([['red'], ['red']])
  })

  it('keeps the place of a year with no income, with no bar and no total', () => {
    const { years, slot } = layoutYearBars(chart([100, 0, 100]), 600)
    expect(years[1]).toMatchObject({ shapes: [], totalLabel: null })
    expect(years[2]!.center - years[0]!.center).toBeCloseTo(2 * slot, 6)
  })

  it('draws nothing with no income or no width', () => {
    expect(layoutYearBars(chart([]), 600).years).toEqual([])
    expect(layoutYearBars(chart([0]), 600).years).toEqual([])
    expect(layoutYearBars(chart([5]), 0).years).toEqual([])
  })
})
