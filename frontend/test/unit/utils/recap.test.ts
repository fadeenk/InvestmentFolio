import { afterEach, describe, expect, it, vi } from 'vitest'
import { AssetKind, ValuationMode } from '~/types/enums'
import type { Debt, Transaction, VaultPayload } from '~/types/vault'
import { recalculateDerivedDataFromTransactions } from '~/utils/ledger'
import { buildRecap, formatGrowth, formatPart, recapYears } from '~/utils/recap'
import type { Recap } from '~/utils/recap'
import { layoutLine, recapSentences } from '~/utils/recapCharts'
import { generateBalanceHistories } from '~/utils/stockBalances'
import { account, otherAsset, profile, profiles, valuation } from '../../helpers/allocation'
import { BUY, cryptoAccount, cryptoPayload, cryptoTx } from '../../helpers/crypto'
import { buy, deposit, sell, stockPayload } from '../../helpers/stock'

const TODAY = '2026-12-30'

function debt(id: string, partial: Partial<Debt> = {}): Debt {
  return {
    id,
    displayName: `Sample debt ${id}`,
    ownerId: 'o1',
    sharePct: 100,
    linkedAssetId: null,
    interestRatePct: null,
    closedOn: null,
    notes: '',
    ...partial,
  }
}

const typed = (id: string, kind: AssetKind.Investment | AssetKind.Cash | AssetKind.Crypto, partial = {}) =>
  account({ id, displayName: `Sample ${id}`, kind, valuationMode: ValuationMode.Typed, ...partial })
const house = (partial = {}) => otherAsset({ id: 'house', displayName: 'Sample house', kind: AssetKind.Property, ...partial })

const file = (overrides: Partial<VaultPayload>): VaultPayload => cryptoPayload({ assets: [], ...overrides })

const cashFile = (...values: Array<[string, number]>): VaultPayload =>
  file({ assets: [typed('bank', AssetKind.Cash)], valuations: values.map(([date, value]) => valuation('bank', value, date)) })

const owned = (recap: Recap) => Object.fromEntries(recap.owned.map(({ key, pct }) => [key, Math.round(pct * 10) / 10]))

describe('recapYears', () => {
  it('starts at the year of the day after the oldest data', () => {
    expect(recapYears(cashFile(['2018-12-31', 100]), TODAY)).toEqual([2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026])
    expect(recapYears(cashFile(['2026-03-01', 100]), TODAY)).toEqual([2026])
  })

  it('starts at 2019 at the earliest, also when the crypto records are older than the rest of the file', () => {
    const payload = file({
      assets: [typed('bank', AssetKind.Cash), cryptoAccount('w1')],
      valuations: [valuation('bank', 100, '2018-12-31')],
      transactions: [cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 50, date: '2017-07-09T12:00:00.000Z' })],
    })
    recalculateDerivedDataFromTransactions(payload, TODAY)
    expect(payload.assets.flatMap((asset) => ('balanceHistory' in asset ? (asset.balanceHistory ?? []) : []))[0]!.date < '2018').toBe(true)
    expect(recapYears(payload, TODAY)[0]).toBe(2019)
    expect(buildRecap(payload, 2022, TODAY).years[0]!.year).toBe(2019)
    expect(recapYears(cashFile(['2015-12-31', 100]), TODAY)[0]).toBe(2019)
  })

  it('has the current year only in a file with no data, or with data of a later day', () => {
    expect(recapYears(file({}), TODAY)).toEqual([2026])
    expect(recapYears(cashFile(['2027-02-01', 100]), TODAY)).toEqual([2026])
    expect(recapYears(cashFile(['2026-12-31', 100]), '2026-12-31')).toEqual([2026])
  })
})

describe('Net worth growth', () => {
  it('compares the end of a year with the end of the year before, and the current year with today', () => {
    const payload = cashFile(['2023-12-31', 1000], ['2024-12-31', 1130], ['2025-06-01', 1500], ['2025-12-31', 1039.6], ['2026-12-29', 1143.56])
    expect(buildRecap(payload, 2024, TODAY).growthPct).toBe(13)
    expect(buildRecap(payload, 2026, TODAY).years).toMatchObject([
      { year: 2024, growthPct: 13 },
      { year: 2025, growthPct: -8 },
      { year: 2026, growthPct: 10 },
    ])
    expect(buildRecap(payload, 2025, TODAY)).toMatchObject({ endsOn: '2025-12-31', growthPct: -8 })
    expect(buildRecap(payload, 2026, TODAY)).toMatchObject({ endsOn: TODAY, growthPct: 10 })
  })

  it.each([
    ['0', 0],
    ['less than 0', -500],
    ['nothing', null],
  ])('has no percentage and no line for a year that starts with %s', (_name, start) => {
    const valuations = [valuation('bank', 900, '2025-06-01'), valuation('bank', 1200, '2026-02-01')]
    if (start !== null) valuations.push(valuation('bank', 0, '2024-12-31'), valuation('loan', -start, '2024-12-31'), valuation('loan', 0, '2025-02-01'))
    const recap = buildRecap(file({ assets: [typed('bank', AssetKind.Cash)], debts: [debt('loan')], valuations }), 2025, TODAY)
    expect(recap.growthPct).toBeNull()
    expect(recap.line).toEqual([])
    expect(recap.years).toEqual([{ year: 2025, growthPct: null, height: 1 }])
    expect(buildRecap(file({ assets: [typed('bank', AssetKind.Cash)], debts: [debt('loan')], valuations }), 2026, TODAY).years).toEqual([
      { year: 2025, growthPct: null, height: 0.75 },
      { year: 2026, growthPct: 33, height: 1 },
    ])
    expect(JSON.stringify(recap)).not.toMatch(/Infinity|NaN/)
  })

  it.each([
    [824.55, '−18%'],
    [1124.5, '+12%'],
    [1125, '+13%'],
    [1004.96, '0%'],
  ])('ends the line at the percentage of the year, for %s against 1000', (end, shown) => {
    const recap = buildRecap(cashFile(['2024-12-31', 1000], ['2025-12-31', end]), 2025, TODAY)
    const { stops } = layoutLine(recap, 480)
    expect([formatGrowth(recap.growthPct), stops.at(-1)!.value, recapSentences(recap).year.at(-1)!.split(': ')[1]]).toEqual([shown, shown, shown])
  })

  it('counts a closed Asset until the day it closed', () => {
    const payload = file({
      assets: [typed('bank', AssetKind.Cash), typed('old', AssetKind.Cash, { closedOn: '2025-05-01' })],
      valuations: [valuation('bank', 500, '2024-12-31'), valuation('old', 500, '2024-12-31')],
    })
    expect(buildRecap(payload, 2025, TODAY).growthPct).toBe(-50)
    expect(owned(buildRecap(payload, 2025, TODAY))).toEqual({ cash: 100 })
  })

  it('has a line from 0% on December 31 to the growth of the year', () => {
    const payload = cashFile(['2024-12-31', 1000], ['2025-07-01', 1500], ['2025-12-31', 1134], ['2026-12-30', 1134])
    const { line } = buildRecap(payload, 2025, TODAY)
    expect(line[0]).toEqual({ date: '2024-12-31', pct: 0 })
    expect(line.at(-1)).toEqual({ date: '2025-12-31', pct: 13.4 })
    expect(line.find(({ date }) => date >= '2025-07-01')!.pct).toBe(50)
    expect(line.length).toBeGreaterThan(50)
    expect(buildRecap(payload, 2026, '2026-01-02').line).toEqual([
      { date: '2025-12-31', pct: 0 },
      { date: '2026-01-02', pct: 0 },
    ])
  })
})

describe('the bars', () => {
  const worths: Array<[string, number]> = Array.from({ length: 9 }, (_, i) => [`${2018 + i}-12-31`, 100 * (i + 1)])
  const yearsOf = (recap: Recap) => recap.years.map(({ year }) => year)

  it.each([
    [2026, '2026-12-31', [2020, 2021, 2022, 2023, 2024, 2025, 2026]],
    [2027, '2027-03-01', [2021, 2022, 2023, 2024, 2025, 2026, 2027]],
    [2025, '2026-12-31', [2019, 2020, 2021, 2022, 2023, 2024, 2025]],
    [2022, '2026-12-31', [2019, 2020, 2021, 2022]],
    [2019, '2026-12-31', [2019]],
  ])('has the year %d and the six years before it, as far back as the history goes', (year, today, shown) => {
    expect(yearsOf(buildRecap(cashFile(...worths), year, today))).toEqual(shown)
    expect(recapYears(cashFile(...worths), today)[0]).toBe(2019)
  })

  it('has the Net worth at the end of each year as a part of the tallest bar, and the change from the year before', () => {
    const payload = cashFile(['2018-12-31', 100], ['2019-12-31', 200], ['2020-12-31', 800], ['2021-12-31', 400], ['2022-06-01', 500])
    expect(buildRecap(payload, 2022, '2022-07-01').years).toEqual([
      { year: 2019, growthPct: 100, height: 0.25 },
      { year: 2020, growthPct: 300, height: 1 },
      { year: 2021, growthPct: -50, height: 0.5 },
      { year: 2022, growthPct: 25, height: 0.625 },
    ])
  })

  it('compares the oldest bar with the year before it, also when that year has no bar', () => {
    expect(buildRecap(cashFile(...worths), 2026, '2026-12-31').years[0]).toMatchObject({ year: 2020, growthPct: 50 })
  })

  it('has no percentage for a first year with no year before it, and keeps its bar', () => {
    const payload = cashFile(['2024-06-01', 500], ['2025-12-31', 1000], ['2026-12-30', 1000])
    expect(buildRecap(payload, 2026, TODAY).years[0]).toEqual({ year: 2024, growthPct: null, height: 0.5 })
  })

  it('goes below 0 with the Net worth, also when it is the largest of all', () => {
    const payload = file({
      assets: [typed('bank', AssetKind.Cash)],
      debts: [debt('loan')],
      valuations: [
        valuation('bank', 1000, '2023-12-31'),
        valuation('loan', 0, '2023-12-31'),
        valuation('loan', 3000, '2024-12-31'),
        valuation('loan', 500, '2025-12-31'),
      ],
    })
    expect(buildRecap(payload, 2025, TODAY).years).toEqual([
      { year: 2024, growthPct: -300, height: -1 },
      { year: 2025, growthPct: null, height: 0.25 },
    ])
  })
})

describe('What I own', () => {
  const YEAR_BEFORE = '2025-06-01'

  it('has investments and the asset classes of each kind before 2026, with Other last', () => {
    const payload = file({
      assets: [
        typed('broker', AssetKind.Investment),
        typed('bank', AssetKind.Cash),
        typed('wallet', AssetKind.Crypto),
        house(),
        otherAsset({ id: 'car', displayName: 'Sample car', kind: AssetKind.Vehicle }),
        otherAsset({ id: 'firm', displayName: 'Sample firm', kind: AssetKind.PrivateInvestment }),
        otherAsset({ id: 'gold', displayName: 'Sample gold', kind: AssetKind.PreciousMetals, investable: true }),
        otherAsset({ id: 'ring', displayName: 'Sample ring', kind: AssetKind.PreciousMetals, investable: false }),
        otherAsset({ id: 'grant', displayName: 'Sample grant', kind: AssetKind.UnvestedStock }),
        otherAsset({ id: 'lent', displayName: 'Sample friend', kind: AssetKind.LentOut }),
      ],
      valuations: [
        valuation('broker', 270, YEAR_BEFORE),
        valuation('bank', 90, YEAR_BEFORE),
        valuation('wallet', 50, YEAR_BEFORE),
        valuation('house', 400, YEAR_BEFORE),
        valuation('car', 60, YEAR_BEFORE),
        valuation('firm', 80, YEAR_BEFORE),
        valuation('gold', 30, YEAR_BEFORE),
        valuation('ring', 20, YEAR_BEFORE),
        valuation('grant', 9000, YEAR_BEFORE),
        valuation('lent', 9000, YEAR_BEFORE),
      ],
    })
    expect(buildRecap(payload, 2025, TODAY).owned).toEqual([
      { key: 'real-estate', label: 'Real estate', pct: 40 },
      { key: 'investments', label: 'Investments', pct: 27 },
      { key: 'cash', label: 'Cash', pct: 9 },
      { key: 'private-companies', label: 'Private companies', pct: 8 },
      { key: 'crypto', label: 'Crypto', pct: 5 },
      { key: 'commodities', label: 'Commodities', pct: 3 },
      { key: 'other', label: 'Other', pct: 8 },
    ])
  })

  it('puts an Asset that is not an investment account in the same group before and after 2026', () => {
    const kinds = [AssetKind.Cash, AssetKind.Crypto, AssetKind.Property, AssetKind.Vehicle, AssetKind.PrivateInvestment, AssetKind.PreciousMetals]
    for (const kind of kinds) {
      for (const investable of [true, false]) {
        const isAccount = kind === AssetKind.Cash || kind === AssetKind.Crypto
        const asset = isAccount ? typed('one', kind, { investable }) : otherAsset({ id: 'one', displayName: 'Sample one', kind, investable })
        const payload = file({ assets: [asset], valuations: [valuation('one', 100, YEAR_BEFORE)] })
        const [before, after] = [2025, 2026].map((year) => buildRecap(payload, year, TODAY).owned)
        expect(before).toEqual(after)
        expect(before).toHaveLength(1)
      }
    }
  })

  it.each([
    ['before 2026', 2025, 'investments'],
    ['from 2026', 2026, 'unclassified'],
  ])('takes a linked Debt off its Asset, uses the Share, and leaves out a Debt with no link, %s', (_name, year, brokerKey) => {
    const payload = file({
      assets: [typed('broker', AssetKind.Investment), house({ sharePct: 50 }), otherAsset({ id: 'car', displayName: 'Sample car', kind: AssetKind.Vehicle })],
      debts: [debt('mortgage', { linkedAssetId: 'house', sharePct: 50 }), debt('car-loan', { linkedAssetId: 'car' }), debt('card')],
      valuations: [
        valuation('broker', 300, YEAR_BEFORE),
        valuation('house', 1000, YEAR_BEFORE),
        valuation('mortgage', 800, YEAR_BEFORE),
        valuation('car', 100, YEAR_BEFORE),
        valuation('car-loan', 150, YEAR_BEFORE),
        valuation('card', 200, YEAR_BEFORE),
      ],
    })
    expect(owned(buildRecap(payload, year, TODAY))).toEqual({ [brokerKey]: 75, 'real-estate': 25 })
  })

  it('has the asset classes from 2026, also of Assets that are not investable', () => {
    const payload = file({
      assets: [
        typed('bank', AssetKind.Cash),
        house({ investable: false }),
        otherAsset({ id: 'ring', displayName: 'Sample ring', kind: AssetKind.PreciousMetals }),
      ],
      valuations: [valuation('bank', 100, YEAR_BEFORE), valuation('house', 800, YEAR_BEFORE), valuation('ring', 100, YEAR_BEFORE)],
    })
    expect(buildRecap(payload, 2026, TODAY).owned).toEqual([
      { key: 'real-estate', label: 'Real estate', pct: 80 },
      { key: 'cash', label: 'Cash', pct: 10 },
      { key: 'other', label: 'Other', pct: 10 },
    ])
  })

  it('is empty when nothing is owned', () => {
    expect(buildRecap(file({}), 2026, TODAY)).toEqual({
      year: 2026,
      endsOn: TODAY,
      growthPct: null,
      years: [{ year: 2026, growthPct: null, height: 0 }],
      line: [],
      owned: [],
    })
  })
})

describe('a past year', () => {
  afterEach(() => vi.useRealTimers())

  const FUNDS = profiles([profile({ symbol: 'ABCD', category: 'Large Blend', mix: { stock: 1, bond: 0, cash: 0, other: 0 } })])

  function sample(today: string, isLater: boolean): VaultPayload {
    vi.useFakeTimers({ now: new Date(`${today}T12:00:00`), toFake: ['Date'] })
    const wallet = {
      ...cryptoAccount('w1'),
      cashReadings: [{ date: '2026-12-31', amount: 100 }, ...(isLater ? [{ date: '2027-02-01', amount: 5000 }] : [])],
    }
    const payload = stockPayload(
      [
        deposit(3000, '2025-12-31'),
        buy(10, 100, '2026-07-02'),
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'ETH', quantity: 1, price: 900, date: '2025-06-04T12:00:00' }),
        ...(isLater ? [sell(8, 300, '2027-01-20'), deposit(70_000, '2027-02-02')] : []),
      ],
      {
        assets: [account({ id: 'acc1', displayName: 'Sample broker' }), wallet, house()],
        fundData: FUNDS,
        valuations: [
          valuation('acc1', 2000, '2025-12-31'),
          valuation('house', 1000, '2025-12-31'),
          ...(isLater ? [valuation('house', 99_000, '2027-02-03')] : []),
        ],
        priceHistory: {
          ABCD: [{ date: '2026-07-02', close: 100 }, { date: '2026-12-30', close: 150 }, ...(isLater ? [{ date: '2027-02-04', close: 900 }] : [])],
          'ETH-USD': [{ date: '2025-06-04', close: 900 }, { date: '2026-12-20', close: 1000 }, ...(isLater ? [{ date: '2027-02-04', close: 9000 }] : [])],
        },
      },
    )
    recalculateDerivedDataFromTransactions(payload)
    generateBalanceHistories(payload, today)
    return payload
  }

  it('is the same after new records, prices, values and cash readings of a later year', () => {
    const before = buildRecap(sample('2027-01-02', false), 2026, '2027-01-02')
    const after = buildRecap(sample('2027-03-10', true), 2026, '2027-03-10')
    expect(before.owned.map(({ key }) => key)).toEqual(['cash', 'us-stocks', 'real-estate', 'crypto'])
    expect(before.growthPct).toBeGreaterThan(0)
    expect(after.owned).toEqual(before.owned)
    expect(after.line).toEqual(before.line)
    expect(after.growthPct).toBe(before.growthPct)
    expect(buildRecap(sample('2027-03-10', true), 2027, '2027-03-10').owned).not.toEqual(before.owned)
  })

  it.each([
    ['a purchase', [buy(100, 30, '2027-02-01')]],
    ['a sale of all shares', [sell(100, 40, '2027-02-01')]],
  ])('is the same after %s of a holding that has no price', (_name, later) => {
    const today = '2027-03-10'
    vi.useFakeTimers({ now: new Date(`${today}T12:00:00`), toFake: ['Date'] })
    const recapOf = (records: Transaction[]) => {
      const payload = stockPayload([deposit(10_000, '2026-01-02'), buy(100, 10, '2026-07-02'), ...records], {
        assets: [account({ id: 'acc1', displayName: 'Sample broker' })],
        valuations: [valuation('acc1', 8000, '2025-12-31')],
      })
      recalculateDerivedDataFromTransactions(payload)
      generateBalanceHistories(payload, today)
      return buildRecap(payload, 2026, today)
    }
    const before = recapOf([])
    expect(before.growthPct).toBe(25)
    expect(owned(before)).toEqual({ cash: 90, unclassified: 10 })
    const after = recapOf(later)
    expect(after.owned).toEqual(before.owned)
    expect(after.line).toEqual(before.line)
    expect(after.growthPct).toBe(before.growthPct)
  })

  it('has the cash that the user typed on a December 31 that is a Sunday, on that day and later', () => {
    const growthOn = (today: string) => {
      vi.useFakeTimers({ now: new Date(`${today}T12:00:00`), toFake: ['Date'] })
      const payload = stockPayload([deposit(1000, '2026-07-01')], {
        assets: [account({ id: 'acc1', displayName: 'Sample broker', cashReadings: [{ date: '2028-12-31', amount: 1500 }] })],
      })
      recalculateDerivedDataFromTransactions(payload)
      generateBalanceHistories(payload, today)
      return buildRecap(payload, 2028, today).growthPct
    }
    expect(growthOn('2028-12-31')).toBe(50)
    expect(growthOn('2029-01-02')).toBe(50)
  })

  it('has the typed cash of an investment account in its growth and in what the user owned', () => {
    const today = '2027-03-10'
    vi.useFakeTimers({ now: new Date(`${today}T12:00:00`), toFake: ['Date'] })
    const cashReadings = [
      { date: '2026-12-30', amount: 500 },
      { date: '2027-02-01', amount: 9000 },
    ]
    const payload = stockPayload([deposit(1000, '2025-12-31'), buy(10, 100, '2026-07-02'), deposit(70, '2027-01-05')], {
      assets: [account({ id: 'acc1', displayName: 'Sample broker', cashReadings })],
      fundData: FUNDS,
      valuations: [valuation('acc1', 1000, '2025-12-31')],
      priceHistory: { ABCD: [{ date: '2026-07-02', close: 100 }] },
    })
    recalculateDerivedDataFromTransactions(payload)
    generateBalanceHistories(payload, today)
    const recap = buildRecap(payload, 2026, today)
    expect(recap.growthPct).toBe(50)
    expect(recap.line.at(-1)).toEqual({ date: '2026-12-31', pct: 50 })
    expect(owned(recap)).toEqual({ 'us-stocks': 66.7, cash: 33.3 })
  })
})

describe('the words of a percentage', () => {
  it('is a whole number with its sign, or a dash', () => {
    expect([13, -8, 0, 1234, null].map(formatGrowth)).toEqual(['+13%', '−8%', '0%', '+1,234%', '—'])
  })

  it('says "<1%" for a group between 0% and 1%', () => {
    expect([0.02, 0.99, 1, 33.5, 99.9].map(formatPart)).toEqual(['<1%', '<1%', '1%', '34%', '100%'])
  })
})

describe('privacy', () => {
  it('returns percentages, parts of the tallest bar, years, dates and group names only', () => {
    const payload = file({
      owners: [{ id: 'o1', name: 'OWNERNAME' }],
      assets: [
        typed('ACCOUNTID', AssetKind.Investment, { displayName: 'ACCOUNTNAME', institution: 'BANKNAME', accountNumber: '918273645', notes: 'NOTETEXT' }),
        house({ id: 'HOUSEID', displayName: 'HOUSENAME' }),
      ],
      debts: [debt('DEBTID', { displayName: 'DEBTNAME', linkedAssetId: 'HOUSEID' })],
      valuations: [
        valuation('ACCOUNTID', 7_654_321, '2024-12-31'),
        valuation('HOUSEID', 8_765_432, '2025-03-01'),
        valuation('DEBTID', 1_357_924, '2025-03-01'),
      ],
    })
    for (const year of recapYears(payload, TODAY)) {
      const recap = buildRecap(payload, year, TODAY)
      expect(Object.keys(recap).sort()).toEqual(['endsOn', 'growthPct', 'line', 'owned', 'year', 'years'])
      for (const row of recap.years) {
        expect(Object.keys(row)).toEqual(['year', 'growthPct', 'height'])
        expect(Math.abs(row.height)).toBeLessThanOrEqual(1)
      }
      for (const row of recap.line) expect(Object.keys(row)).toEqual(['date', 'pct'])
      for (const row of recap.owned) expect(Object.keys(row)).toEqual(['key', 'label', 'pct'])
      const text = JSON.stringify(recap)
      expect(text).not.toMatch(/OWNER|ACCOUNT|BANK|HOUSE|DEBT|NOTE|\$/)
      expect(text).not.toMatch(/7654321|8765432|1357924|7407508|918273645/)
    }
  })
})
