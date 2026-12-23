// A made-up vault with many investment accounts and many years of income.

/** First year, last year, income of the first year, growth per year, share of interest. */
type Plan = [name: string, first: number, last: number, start: number, growth: number, interest: number]

const LAST_YEAR = 2026

const ACCOUNTS: Plan[] = [
  ['Alder Brokerage', 2017, 2026, 60, 1.25, 0.05],
  ['Birch Roth IRA', 2018, 2026, 90, 1.2, 0],
  ['Birch Traditional IRA', 2018, 2025, 140, 1.15, 0],
  ['Cedar 401(k)', 2019, 2023, 210, 1.3, 0],
  ['Cedar Roth 401(k)', 2019, 2023, 150, 1.3, 0],
  ['Dogwood Trading', 2020, 2023, 60, 1.4, 0.1],
  ['Elm Personal', 2020, 2024, 80, 1.2, 0.2],
  ['Elm Business', 2021, 2025, 700, 0.8, 0.1],
  ['Fir Individual', 2025, 2026, 500, 2.2, 0.75],
  ['Fir Roth', 2024, 2026, 180, 1.4, 0],
  ['Fir Traditional', 2024, 2026, 260, 1.3, 0],
  ['Hazel HSA', 2022, 2026, 120, 1.35, 0.05],
  ['Hazel HSA (history)', 2018, 2022, 40, 1.4, 0],
]

const account = (id: string, displayName: string) => ({
  id,
  kind: 'investment',
  displayName,
  valuationMode: 'typed',
  closedOn: null,
  bank: 'OTHER',
  type: 'BROKERAGE',
  accountNumber: '0001',
  balanceHistory: Array.from({ length: 12 }, (_, month) => ({ date: `${LAST_YEAR}-${String(month + 1).padStart(2, '0')}-01`, balance: 1000 + 100 * month })),
})

/** 13 accounts from 2017 to 2026. With `firstYear` below 2017, the first account has more income in the years before 2017. `names` replaces account names. */
export function incomePayload({ firstYear = 2017, names = {} }: { firstYear?: number; names?: Record<string, string> } = {}) {
  const dividends = ACCOUNTS.flatMap(([, first, last, start, growth, interest], i) => {
    const from = i === 0 ? firstYear : first
    return Array.from({ length: last - from + 1 }, (_, n) => from + n).flatMap((year) => {
      const base = year < first ? start * 15 : start * growth ** (year - first)
      const total = base * (1 + 0.25 * Math.sin(year * 3 + i))
      return (['Dividend', 'Interest'] as const).flatMap((incomeType) => {
        const amount = Math.round(total * (incomeType === 'Interest' ? interest : 1 - interest) * 100) / 100
        const id = `${incomeType}-${i}-${year}`
        return amount > 0
          ? [{ id, accountId: `a${i}`, transactionId: `tx-${id}`, date: `${year}-06-15`, symbol: 'SMPL', incomeType, amount, taxYear: year }]
          : []
      })
    })
  })
  return {
    schemaVersion: 9,
    syncOnOpen: false,
    owners: [{ id: 'o1', name: 'Me' }],
    assets: ACCOUNTS.map(([name], i) => account(`a${i}`, names[name] ?? name)),
    dividends,
  } as never
}
