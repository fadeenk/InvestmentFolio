import { describe, expect, it } from 'vitest'
import { TransactionType } from '~/types/enums'
import type { IncomeRecord } from '~/types/vault'
import { incomeCharts } from '~/utils/incomeCharts'
import type { YearBars } from '~/utils/yearBars'

const { Dividend, Interest } = TransactionType

let counter = 0
const paid = (accountId: string, taxYear: number, amount: number, incomeType: IncomeRecord['incomeType'] = Dividend): IncomeRecord => {
  counter++
  return { id: `i${counter}`, transactionId: `t${counter}`, accountId, taxYear, amount, incomeType, date: `${taxYear}-06-15`, symbol: 'SMPL' }
}

/** Accounts a1, a2, … with the names "Account 1", "Account 2", … */
const accounts = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `a${i + 1}`, displayName: `Account ${i + 1}` }))
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

const [GREEN, BLUE, AMBER, VIOLET, RED] = [0, 1, 2, 4, 3].map((n) => `var(--chart-${n})`)
const GRAY = 'var(--chart-others)'

const yearsOf = (chart: YearBars) => chart.years.map((entry) => entry.year)
const series = (chart: YearBars) => chart.series.map(({ label, color }) => [label, color])
const yearOf = (chart: YearBars, year: number) => chart.years.find((entry) => entry.year === year)!

describe('incomeCharts', () => {
  it('stacks dividends and interest of a year, and lists the accounts in its box', () => {
    const { byType } = incomeCharts([paid('a1', 2026, 30), paid('a1', 2026, 10, Interest), paid('a2', 2026, 50)], accounts(2))

    expect(series(byType)).toEqual([
      ['Dividends', GREEN],
      ['Interest', BLUE],
    ])
    expect(byType.years).toEqual([
      {
        year: 2026,
        total: 90,
        parts: [80, 10],
        box: [
          [
            { label: 'Dividends', amount: 80, color: GREEN },
            { label: 'Interest', amount: 10, color: BLUE },
          ],
          [
            { label: 'Account 2', amount: 50, color: null },
            { label: 'Account 1', amount: 40, color: null },
          ],
        ],
      },
    ])
  })

  it('has one color and one series for 1 account', () => {
    const { dividends, interest } = incomeCharts([paid('a1', 2025, 30), paid('a1', 2026, 40), paid('a1', 2026, 5, Interest)], accounts(1))
    expect(series(dividends)).toEqual([['Account 1', GREEN]])
    expect(series(interest)).toEqual([['Account 1', GREEN]])
    expect(dividends.years.map((entry) => entry.parts)).toEqual([[30], [40]])
  })

  it('has a legend that names the only account with interest, unless the filter or the vault has just that account', () => {
    const records = [paid('a1', 2026, 30), paid('a2', 2026, 40), paid('a2', 2026, 5, Interest)]
    const { byType, interest } = incomeCharts(records, accounts(2))
    expect(series(interest)).toEqual([['Account 2', GREEN]])
    expect([byType.hasLegend, interest.hasLegend]).toEqual([true, true])

    const selected = incomeCharts(records, accounts(2), 'a2')
    expect([selected.byType, selected.dividends, selected.interest].map((chart) => chart.hasLegend)).toEqual([true, false, false])
    expect(incomeCharts([paid('a1', 2026, 5, Interest)], accounts(1)).interest.hasLegend).toBe(false)
  })

  it('gives 5 of 13 accounts a color, in a fixed order, and adds up the others', () => {
    const records = range(1, 13).map((n) => paid(`a${n}`, 2026, n * 10))
    const { byType, dividends } = incomeCharts(records, accounts(13))

    expect(series(dividends)).toEqual([
      ['Account 13', GREEN],
      ['Account 12', BLUE],
      ['Account 11', AMBER],
      ['Account 10', VIOLET],
      ['Account 9', RED],
      ['8 other accounts', GRAY],
    ])
    const [year] = dividends.years
    expect(year!.parts).toEqual([130, 120, 110, 100, 90, 360])
    expect(year!.total).toBe(910)

    // The box: 10 accounts, largest first, with the gray ones, and one line for the rest.
    const [lines] = year!.box
    expect(lines).toHaveLength(11)
    expect(lines!.slice(4, 6)).toEqual([
      { label: 'Account 9', amount: 90, color: RED },
      { label: 'Account 8', amount: 80, color: GRAY },
    ])
    expect(lines!.at(-1)).toEqual({ label: '3 more accounts', amount: 60, color: null })

    const box = byType.years[0]!.box[1]!
    expect(box.map((line) => line.label)).toEqual([
      ...range(8, 13)
        .reverse()
        .map((n) => `Account ${n}`),
      '7 more accounts',
    ])
    expect(box.at(-1)!.amount).toBe(280)
  })

  it('keeps the same number of parts and lines for 50 accounts, and loses no amount', () => {
    const records = range(1, 50).flatMap((n) => [paid(`a${n}`, 2025, n), paid(`a${n}`, 2026, n + 0.1), paid(`a${n}`, 2026, 0.2, Interest)])
    const { byType, dividends, interest } = incomeCharts(records, accounts(50))

    for (const chart of [dividends, interest]) {
      expect(chart.series).toHaveLength(6)
      expect(chart.series.at(-1)!.label).toBe('45 other accounts')
      expect(yearOf(chart, 2026).box[0]).toHaveLength(11)
    }
    expect(yearOf(dividends, 2026).total).toBe(1280)
    expect(yearOf(interest, 2026).total).toBe(10)
    expect(yearOf(byType, 2026)).toMatchObject({ total: 1290, parts: [1280, 10] })
    for (const { total, parts, box } of [...byType.years, ...dividends.years, ...interest.years]) {
      expect(parts.reduce((sum, part) => sum + part, 0)).toBeCloseTo(total, 6)
      expect(box.at(-1)!.reduce((sum, line) => sum + line.amount, 0)).toBeCloseTo(total, 6)
    }
  })

  it('has one bar for 1 year, and 30 bars for 30 years', () => {
    expect(yearsOf(incomeCharts([paid('a1', 2026, 5)], accounts(1)).byType)).toEqual([2026])
    const many = incomeCharts(
      range(1997, 2026).map((year) => paid('a1', year, 5)),
      accounts(1),
    )
    expect(yearsOf(many.byType)).toEqual(range(1997, 2026))
  })

  it('keeps the place of a year with no income, and gives the 3 charts the same years', () => {
    const { byType, dividends, interest } = incomeCharts([paid('a1', 2020, 5), paid('a1', 2023, 5), paid('a1', 2019, 5, Interest)], accounts(1))
    for (const chart of [byType, dividends, interest]) expect(yearsOf(chart)).toEqual([2019, 2020, 2021, 2022, 2023])
    expect(yearOf(dividends, 2021)).toEqual({ year: 2021, total: 0, parts: [0], box: [[]] })
    expect(yearOf(byType, 2021)).toMatchObject({ total: 0, parts: [0, 0] })
  })

  it('keeps a new, large account out of the gray part', () => {
    // 6 accounts have more in total than the new one, which has the highest amount of any one year.
    const old = range(1, 6).flatMap((n) => range(2017, 2026).map((year) => paid(`a${n}`, year, 100 + n)))
    const { dividends } = incomeCharts([...old, paid('a7', 2026, 500)], accounts(7))
    expect(dividends.series[0]).toEqual({ label: 'Account 7', color: GREEN })
    expect(dividends.series.at(-1)).toEqual({ label: '2 other accounts', color: GRAY })
  })

  it('gives an account with a color in both charts the same one, and no color to 2 accounts of a chart', () => {
    const records = [
      ...range(1, 5).map((n) => paid(`a${n}`, 2026, 100 - n)),
      // Largest interest first: a7, a4, a6, a2, a8. Account 9 is gray.
      ...[7, 4, 6, 2, 8, 9].map((n, i) => paid(`a${n}`, 2026, 50 - i, Interest)),
    ]
    const { dividends, interest } = incomeCharts(records, accounts(9))
    expect(series(dividends)).toEqual([
      ['Account 1', GREEN],
      ['Account 2', BLUE],
      ['Account 3', AMBER],
      ['Account 4', VIOLET],
      ['Account 5', RED],
    ])
    // The parts keep the order of the colors, because that order is the one that is safe side by side.
    expect(series(interest)).toEqual([
      ['Account 7', GREEN],
      ['Account 2', BLUE],
      ['Account 6', AMBER],
      ['Account 4', VIOLET],
      ['Account 8', RED],
      ['1 other account', GRAY],
    ])
  })

  it('shows only the selected account, with the color that it has beside the others', () => {
    const records = [paid('a1', 2020, 90), paid('a2', 2025, 80), paid('a2', 2026, 3, Interest), paid('a3', 2026, 70)]
    const { byType, dividends, interest } = incomeCharts(records, accounts(3), 'a2')
    expect(series(dividends)).toEqual([['Account 2', BLUE]])
    expect(series(interest)).toEqual([['Account 2', BLUE]])
    expect(byType.years.map((entry) => [entry.year, entry.total])).toEqual([
      [2025, 80],
      [2026, 3],
    ])
  })

  it('gives a selected account from the gray part the first color', () => {
    const records = range(1, 6).map((n) => paid(`a${n}`, 2026, 100 - n))
    expect(series(incomeCharts(records, accounts(6), 'a6').dividends)).toEqual([['Account 6', GREEN]])
  })

  it('keeps 2 accounts with the same name apart', () => {
    const twins = [
      { id: 'a1', displayName: 'Same name' },
      { id: 'a2', displayName: 'Same name' },
    ]
    const { dividends } = incomeCharts([paid('a1', 2026, 10), paid('a2', 2026, 20)], twins)
    expect(dividends.years[0]!.parts).toEqual([20, 10])
  })

  it('has no interest series when there are only dividends', () => {
    const { byType, interest } = incomeCharts([paid('a1', 2025, 5), paid('a1', 2026, 5)], accounts(1))
    expect(byType.years.map((entry) => entry.parts)).toEqual([
      [5, 0],
      [5, 0],
    ])
    expect(interest.series).toEqual([])
    expect(interest.years.map((entry) => entry.total)).toEqual([0, 0])
  })

  it('has no years with no data, and counts no other kind of income and no other account', () => {
    const other = [paid('a1', 2026, 5, TransactionType.Staking), paid('cash', 2026, 5, Interest), paid('a1', 2026, 0)]
    for (const records of [[], other]) {
      const charts = incomeCharts(records, accounts(1))
      for (const chart of Object.values(charts)) expect(chart.years).toEqual([])
    }
  })
})
