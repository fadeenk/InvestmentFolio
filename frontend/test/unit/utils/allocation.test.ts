import { describe, expect, it } from 'vitest'
import {
  AccountType,
  AllocationClass,
  AssetKind,
  AssetType,
  Bank,
  Liquidity,
  Metal,
  Region,
  Sector,
  TaxTreatment,
  ValuationMode,
  WeightUnit,
} from '~/types/enums'
import { buildBreakdowns, holdingSymbols, institutionOf, isFundDataStale, looksLikeTicker, taxTreatmentOf, wantedSymbols } from '~/utils/allocation'
import type { AllocationInput, AllocationOptions, BreakdownRow } from '~/utils/allocation'
import type { Account } from '~/types/vault'
import { TODAY, account, otherAsset, position, profile, profiles, valuation } from '../../helpers/allocation'

const SPXX = profile({
  symbol: 'SPXX',
  name: 'Sample US Index',
  category: 'Large Blend',
  mix: { stock: 1, bond: 0, cash: 0, other: 0 },
  sectors: { [Sector.Technology]: 0.5, [Sector.Healthcare]: 0.5 },
})
const BNDX = profile({ symbol: 'BNDX', category: 'Intermediate Core Bond', mix: { stock: 0, bond: 1, cash: 0, other: 0 } })

/** One of every kind of Asset, with made-up values. Counted total: 3,180. */
function sample(overrides: Partial<AllocationInput> = {}): AllocationInput {
  const assets: AllocationInput['assets'] = [
    account({ id: 'brk', displayName: 'Sample brokerage', bank: Bank.SCHWAB, type: AccountType.BROKERAGE, currentBalance: 1100 }),
    account({ id: 'roth', displayName: 'Sample Roth', bank: Bank.SCHWAB, type: AccountType.ROTH, currentBalance: 500 }),
    account({ id: 'hsa', displayName: 'Sample HSA', bank: Bank.OPTUM, type: AccountType.HSA, currentBalance: 200 }),
    account({ id: 'cash', displayName: 'Sample savings', kind: AssetKind.Cash, type: AccountType.CASH, valuationMode: ValuationMode.Typed }),
    account({ id: 'btc', displayName: 'Sample wallet', kind: AssetKind.Crypto, currentBalance: 150 }),
    otherAsset({ id: 'home', displayName: 'Sample house', kind: AssetKind.Property, sharePct: 50, ownerId: 'o2' }),
    otherAsset({ id: 'car', displayName: 'Sample car', kind: AssetKind.Vehicle }),
    otherAsset({ id: 'bar', displayName: 'Sample gold bar', kind: AssetKind.PreciousMetals, investable: true }),
    otherAsset({ id: 'ring', displayName: 'Sample jewelry', kind: AssetKind.PreciousMetals, investable: false }),
    otherAsset({ id: 'startup', displayName: 'Sample startup', kind: AssetKind.PrivateInvestment, investable: true }),
    otherAsset({ id: 'loan', displayName: 'Sample loan to a friend', kind: AssetKind.LentOut }),
    otherAsset({ id: 'old', displayName: 'Sample old boat', kind: AssetKind.Vehicle, closedOn: '2026-06-01' }),
  ]
  return {
    owners: [
      { id: 'o1', name: 'Me' },
      { id: 'o2', name: 'Joint' },
    ],
    assets,
    debts: [
      { id: 'd1', displayName: 'Sample mortgage', ownerId: 'o2', sharePct: 100, linkedAssetId: 'home', interestRatePct: null, closedOn: null, notes: '' },
    ],
    valuations: [
      valuation('cash', 300),
      valuation('home', 1000),
      valuation('car', 200),
      valuation('bar', 100),
      valuation('ring', 50),
      valuation('startup', 80),
      valuation('loan', 999),
      valuation('old', 5000, '2026-01-01'),
      valuation('d1', 400),
    ],
    positions: [
      position('brk', 'SPXX', 600),
      position('brk', 'BNDX', 400, AssetType.MutualFund),
      position('roth', 'SPXX', 500),
      position('hsa', 'Sample HSA Fund', 200, AssetType.MutualFund),
    ],
    fundData: profiles([SPXX, BNDX]),
    fundOverrides: {},
    ...overrides,
  }
}

function values(rows: BreakdownRow[]): Record<string, number> {
  return Object.fromEntries(rows.map((r) => [r.key, r.value]))
}

describe('buildBreakdowns: a precious-metals Asset with a weight', () => {
  it('counts it at the saved metal price, as the Net worth page does', () => {
    const base = sample()
    const assets = base.assets.map((a) =>
      a.id === 'bar'
        ? { ...a, valuationMode: ValuationMode.Calculated, metal: { metal: Metal.Gold, weight: 1, unit: WeightUnit.TroyOunce, purityPct: 100 } }
        : a,
    ) as AllocationInput['assets']
    const b = buildBreakdowns({ ...base, assets, priceHistory: { 'GC=F': [{ date: '2026-11-30', close: 150 }] } }, { today: TODAY })

    // The typed value of the bar was 100; the price makes it 150.
    expect(values(b.assetClass)[AllocationClass.Commodities]).toBe(150)
    expect(b.total).toBe(3230)
  })
})

describe('buildBreakdowns: asset class', () => {
  const b = buildBreakdowns(sample(), { today: TODAY })

  it('totals the counted assets, without debts, lent-out money or closed assets', () => {
    expect(b.total).toBe(3180)
  })

  it('sorts every kind of asset into a class and splits investments by position', () => {
    expect(values(b.assetClass)).toEqual({
      [AllocationClass.UsStocks]: 1100,
      [AllocationClass.Bonds]: 400,
      [AllocationClass.Cash]: 400, // 100 in the brokerage, 300 in savings
      [AllocationClass.RealEstate]: 500, // 50% of 1,000
      [AllocationClass.Crypto]: 150,
      [AllocationClass.PrivateCompanies]: 80,
      [AllocationClass.Commodities]: 100,
      [AllocationClass.Other]: 250, // car and jewelry
      [AllocationClass.Unclassified]: 200, // the HSA fund with no data
    })
  })

  it('adds up to the total and gives percents', () => {
    expect(b.assetClass.reduce((s, r) => s + r.value, 0)).toBe(b.total)
    expect(b.assetClass.find((r) => r.key === AllocationClass.UsStocks)!.pct).toBeCloseTo((1100 / 3180) * 100)
  })

  it('lists the classes largest first, ties in the fixed order, and Other and Not classified last', () => {
    expect(b.assetClass.map((r) => r.key)).toEqual([
      AllocationClass.UsStocks,
      AllocationClass.RealEstate,
      AllocationClass.Bonds,
      AllocationClass.Cash,
      AllocationClass.Crypto,
      AllocationClass.Commodities,
      AllocationClass.PrivateCompanies,
      AllocationClass.Other,
      AllocationClass.Unclassified,
    ])
    expect(b.assetClass.at(-1)!.label).toBe('Not classified')
  })

  it('names the holdings and Assets in each row, largest first, and they add up to the row', () => {
    for (const row of b.assetClass) {
      expect(row.sources!.reduce((s, x) => s + x.value, 0)).toBeCloseTo(row.value, 2)
    }
    const cash = b.assetClass.find((r) => r.key === AllocationClass.Cash)!
    expect(cash.sources!.map((s) => s.value)).toEqual([300, 100])
    const other = b.assetClass.find((r) => r.key === AllocationClass.Other)!
    expect(other.sources!.every((s) => !s.label.includes(' · '))).toBe(true)
  })

  it('reports the value with no class', () => {
    expect(b.unclassifiedValue).toBe(200)
  })
})

describe('buildBreakdowns: the cash of a crypto account', () => {
  const withCash = (cashBalance: number, partial: Partial<Account> = {}) => {
    const base = sample()
    return { ...base, assets: base.assets.map((a) => (a.id === 'btc' ? { ...a, cashBalance, ...partial } : a)) as AllocationInput['assets'] }
  }

  it('counts it as cash, and only the coins as crypto', () => {
    const b = buildBreakdowns(withCash(40), { today: TODAY })

    expect(b.total).toBe(3180)
    expect(values(b.assetClass)).toMatchObject({ [AllocationClass.Crypto]: 110, [AllocationClass.Cash]: 440 })
    expect(values(b.liquidity)).toMatchObject({ [Liquidity.CashNow]: 440, [Liquidity.CashWithinMonth]: 1610 })
    expect(b.assetClass.find((r) => r.key === AllocationClass.Cash)!.sources).toContainEqual({ label: 'Cash · Sample wallet', value: 40 })
    expect(b.assetClass.find((r) => r.key === AllocationClass.Crypto)!.sources).toEqual([{ label: 'Sample wallet', value: 110 }])
  })

  it.each([
    ['more than the account is worth', 500, { [AllocationClass.Cash]: 550 }],
    ['below 0', -20, { [AllocationClass.Cash]: 400, [AllocationClass.Crypto]: 150 }],
  ])('keeps the total when the cash is %s', (_name, cash, classes) => {
    const b = buildBreakdowns(withCash(cash), { today: TODAY })
    expect(b.total).toBe(3180)
    expect(values(b.assetClass)).toMatchObject(classes)
  })

  it('counts a typed crypto account as crypto', () => {
    const input = withCash(40, { valuationMode: ValuationMode.Typed })
    const b = buildBreakdowns({ ...input, valuations: [...input.valuations, valuation('btc', 150)] }, { today: TODAY })
    expect(values(b.assetClass)[AllocationClass.Crypto]).toBe(150)
  })
})

describe('buildBreakdowns: linked Debts and a past date', () => {
  const debt = (id: string, linkedAssetId: string | null): AllocationInput['debts'][number] => ({
    id,
    displayName: `Sample debt ${id}`,
    ownerId: 'o1',
    sharePct: 100,
    linkedAssetId,
    interestRatePct: null,
    closedOn: null,
    notes: '',
  })

  it('takes the linked Debts off their Asset, and leaves out an Asset with nothing left', () => {
    const base = sample()
    const input = {
      ...base,
      debts: [...base.debts, debt('car-loan', 'car'), debt('card', null)],
      valuations: [...base.valuations, valuation('car-loan', 260), valuation('card', 70)],
    }
    const b = buildBreakdowns(input, { today: TODAY, subtractLinkedDebts: true })

    expect(values(b.assetClass)).toMatchObject({ [AllocationClass.RealEstate]: 100, [AllocationClass.Other]: 50 })
    expect(b.total).toBe(3180 - 400 - 200)
    expect(buildBreakdowns(input, { today: TODAY }).total).toBe(3180)
  })

  it('takes a Debt off each part of an investment account in proportion', () => {
    const base = sample()
    const input = { ...base, debts: [...base.debts, debt('margin', 'brk')], valuations: [...base.valuations, valuation('margin', 550)] }
    const partsOf = (options: AllocationOptions) =>
      Object.fromEntries(
        buildBreakdowns(input, options)
          .assetClass.flatMap((r) => r.sources ?? [])
          .filter((s) => s.label.endsWith('Sample brokerage'))
          .map((s) => [s.label.split(' ')[0], s.value]),
      )

    expect(partsOf({ today: TODAY })).toEqual({ SPXX: 600, BNDX: 400, Cash: 100 })
    expect(partsOf({ today: TODAY, subtractLinkedDebts: true })).toEqual({ SPXX: 300, BNDX: 200, Cash: 50 })
  })

  it('leaves out an Asset with a linked Debt whose value rounds to nothing, and keeps the others', () => {
    const base = sample()
    const input = {
      ...base,
      assets: [...base.assets, otherAsset({ id: 'scrap', displayName: 'Sample scrap', kind: AssetKind.Other, sharePct: 1 })],
      debts: [...base.debts, debt('scrap-loan', 'scrap')],
      valuations: [...base.valuations, valuation('scrap', 0.3)],
    }
    const withoutScrap = buildBreakdowns(base, { today: TODAY, subtractLinkedDebts: true })
    expect(buildBreakdowns(input, { today: TODAY, subtractLinkedDebts: true }).assetClass).toEqual(withoutScrap.assetClass)
  })

  it('takes the values of the day it is asked for', () => {
    const base = sample()
    const input = { ...base, valuations: [...base.valuations, valuation('car', 350, '2025-12-31')] }
    const b = buildBreakdowns(input, { today: TODAY, valuesOn: '2025-12-31' })
    expect(b.total).toBe(350)
  })
})

describe('buildBreakdowns: stock details', () => {
  const b = buildBreakdowns(sample(), { today: TODAY })

  it('covers only the stock in US and International stocks', () => {
    expect(b.stockTotal).toBe(1100)
    expect(values(b.region)).toEqual({ [Region.Us]: 1100 })
  })

  it('breaks stock down by size and by sector', () => {
    expect(values(b.size)).toEqual({ large: 1100 })
    expect(values(b.sector)).toEqual({ [Sector.Technology]: 550, [Sector.Healthcare]: 550 })
    expect(b.sector[0]!.pct).toBeCloseTo(50)
  })

  it('shows stock with no sector data as Unknown', () => {
    const noSectors = buildBreakdowns(sample({ fundData: profiles([{ ...SPXX, sectors: {} }, BNDX]) }), { today: TODAY })

    expect(noSectors.sector.map((r) => r.label)).toEqual(['Unknown'])
    expect(noSectors.sector[0]!.value).toBe(1100)
  })

  it('splits stock into regions when the funds are international', () => {
    const intl = profile({ symbol: 'INTX', category: 'Foreign Large Blend', mix: { stock: 1, bond: 0, cash: 0, other: 0 } })
    const input = sample({ fundData: profiles([SPXX, BNDX, intl]), positions: [position('brk', 'INTX', 1000), position('roth', 'SPXX', 500)] })
    const result = buildBreakdowns(input, { today: TODAY })

    expect(values(result.region)).toEqual({ [Region.Us]: 500, [Region.Developed]: 1000 })
    expect(result.assetClass.find((r) => r.key === AllocationClass.IntlStocks)!.value).toBe(1000)
  })
})

describe('buildBreakdowns: tax treatment and liquidity', () => {
  const b = buildBreakdowns(sample(), { today: TODAY })

  it('sorts by account type', () => {
    expect(values(b.tax)).toEqual({
      [TaxTreatment.Taxable]: 2480,
      [TaxTreatment.TaxFree]: 500,
      [TaxTreatment.Hsa]: 200,
    })
  })

  it('treats traditional accounts as tax-deferred', () => {
    const input = sample()
    input.assets = [account({ id: 'ira', displayName: 'Sample IRA', type: AccountType.TRADITIONAL401K, currentBalance: 700 })]
    input.positions = [position('ira', 'SPXX', 700)]
    const result = buildBreakdowns(input, { today: TODAY })

    expect(values(result.tax)).toEqual({ [TaxTreatment.TaxDeferred]: 700 })
    expect(values(result.liquidity)).toEqual({ [Liquidity.Locked]: 700 })
  })

  it('sorts by liquidity', () => {
    expect(values(b.liquidity)).toEqual({
      [Liquidity.CashNow]: 400, // savings and the brokerage cash
      [Liquidity.CashWithinMonth]: 1650, // brokerage positions, HSA, crypto, car, gold bar
      [Liquidity.Locked]: 500, // Roth
      [Liquidity.HardToSell]: 630, // house, jewelry, startup
    })
    expect(b.liquidity.reduce((s, r) => s + r.value, 0)).toBe(b.total)
  })
})

describe('buildBreakdowns: where it is held and owner', () => {
  const b = buildBreakdowns(sample(), { today: TODAY })

  it('groups accounts under their bank or broker, and other assets as held directly', () => {
    expect(b.held.map((g) => [g.institution, g.value])).toEqual([
      ['Schwab', 1600],
      ['Held directly', 930],
      ['Other institution', 450],
      ['Optum', 200],
    ])
    const schwab = b.held[0]!
    expect(schwab.accounts.map((a) => [a.label, a.value])).toEqual([
      ['Sample brokerage', 1100],
      ['Sample Roth', 500],
    ])
  })

  it('totals each owner', () => {
    expect(values(b.owner)).toEqual({ Me: 2680, Joint: 500 })
  })
})

describe('buildBreakdowns: investable filter', () => {
  it('counts only investable assets', () => {
    const b = buildBreakdowns(sample(), { today: TODAY, investableOnly: true })

    // Left out: house (500), car (200) and jewelry (50).
    expect(b.total).toBe(2430)
    expect(values(b.assetClass)[AllocationClass.RealEstate]).toBeUndefined()
    expect(values(b.assetClass)[AllocationClass.Other]).toBeUndefined()
  })
})

describe('buildBreakdowns: accounts and positions', () => {
  it('shrinks positions that are worth more than the account', () => {
    const input = sample()
    input.assets = [account({ id: 'brk', displayName: 'Sample brokerage', currentBalance: 500 })]
    input.positions = [position('brk', 'SPXX', 600), position('brk', 'BNDX', 400)]
    const b = buildBreakdowns(input, { today: TODAY })

    expect(b.total).toBe(500)
    expect(values(b.assetClass)).toEqual({ [AllocationClass.UsStocks]: 300, [AllocationClass.Bonds]: 200 })
  })

  it('counts the cash of a calculated account as Cash and the rest of a typed account as not classified', () => {
    const input = sample()
    input.assets = [
      account({ id: 'calc', displayName: 'Sample calculated', currentBalance: 100 }),
      account({ id: 'typed', displayName: 'Sample typed', valuationMode: ValuationMode.Typed }),
    ]
    input.valuations = [valuation('typed', 700)]
    input.positions = []
    const b = buildBreakdowns(input, { today: TODAY })

    expect(values(b.assetClass)).toEqual({ [AllocationClass.Cash]: 100, [AllocationClass.Unclassified]: 700 })
  })

  it('uses the latest record of a symbol and skips a sold position', () => {
    const input = sample()
    input.assets = [account({ id: 'brk', displayName: 'Sample brokerage', currentBalance: 300 })]
    const sold = { ...position('brk', 'BNDX', 999), quantity: 0 }
    input.positions = [position('brk', 'SPXX', 100), position('brk', 'SPXX', 300), sold]
    const b = buildBreakdowns(input, { today: TODAY })

    expect(values(b.assetClass)).toEqual({ [AllocationClass.UsStocks]: 300 })
  })

  it('counts value × Share', () => {
    const input = sample()
    input.assets = [account({ id: 'brk', displayName: 'Sample brokerage', currentBalance: 1000, sharePct: 50 })]
    input.positions = [position('brk', 'SPXX', 800)]
    const b = buildBreakdowns(input, { today: TODAY })

    expect(b.total).toBe(500)
    expect(values(b.assetClass)).toEqual({ [AllocationClass.UsStocks]: 400, [AllocationClass.Cash]: 100 })
  })

  it('counts a Treasury bill as Cash and a bond with no data as Bonds', () => {
    const input = sample()
    input.assets = [account({ id: 'brk', displayName: 'Sample brokerage', currentBalance: 300 })]
    input.positions = [position('brk', '912345AB1', 200, AssetType.CashEquivalent), position('brk', 'SAMPLE BOND', 100, AssetType.Bond)]
    const b = buildBreakdowns(input, { today: TODAY })

    expect(values(b.assetClass)).toEqual({ [AllocationClass.Cash]: 200, [AllocationClass.Bonds]: 100 })
  })

  it('returns empty rows for an empty file', () => {
    const b = buildBreakdowns({ ...sample(), assets: [], debts: [], valuations: [], positions: [] }, { today: TODAY })

    expect(b.total).toBe(0)
    expect(b.assetClass).toEqual([])
    expect(b.held).toEqual([])
    expect(b.funds).toEqual([])
    expect(b.oldestFundData).toBeNull()
  })
})

describe('buildBreakdowns: user overrides and the Funds table', () => {
  it('lets the user set a holding that has no ticker', () => {
    const input = sample({ fundOverrides: { 'SAMPLE HSA FUND': { assetClass: AllocationClass.Bonds } } })
    const b = buildBreakdowns(input, { today: TODAY })

    expect(values(b.assetClass)[AllocationClass.Bonds]).toBe(600)
    expect(b.unclassifiedValue).toBe(0)
  })

  it('lists each symbol once across accounts, largest first, with its data status', () => {
    const b = buildBreakdowns(sample(), { today: TODAY })

    expect(b.funds.map((f) => [f.symbol, f.value, f.status])).toEqual([
      ['SPXX', 1100, 'data'],
      ['BNDX', 400, 'data'],
      ['SAMPLE HSA FUND', 200, 'missing'],
    ])
    expect(b.funds[0]).toMatchObject({ name: 'Sample US Index', category: 'Large Blend', topClass: AllocationClass.UsStocks })
    expect(b.funds[2]).toMatchObject({ unclassifiedValue: 200, hasOverride: false })
  })

  it('marks a holding with only the user data, and fund data over 30 days old', () => {
    const input = sample({
      fundOverrides: { 'SAMPLE HSA FUND': { assetClass: AllocationClass.Cash } },
      fundData: profiles([{ ...SPXX, fetchedAt: '2026-10-01T00:00:00.000Z' }, BNDX]),
    })
    const b = buildBreakdowns(input, { today: TODAY })

    expect(b.funds.find((f) => f.symbol === 'SAMPLE HSA FUND')).toMatchObject({ status: 'override', hasOverride: true })
    expect(b.funds.find((f) => f.symbol === 'SPXX')!.status).toBe('stale')
  })

  it('reports the oldest read time among the data in use', () => {
    const input = sample({
      fundData: profiles([
        { ...SPXX, fetchedAt: '2026-11-10T09:00:00.000Z' },
        { ...BNDX, fetchedAt: '2026-11-20T09:00:00.000Z' },
      ]),
    })

    expect(buildBreakdowns(input, { today: TODAY }).oldestFundData).toBe('2026-11-10T09:00:00.000Z')
  })
})

describe('buildBreakdowns: overrides and old data', () => {
  it('does not count the age of Yahoo data for a holding the user put in one class', () => {
    const input = sample({
      fundOverrides: { SPXX: { assetClass: AllocationClass.Bonds } },
      fundData: profiles([{ ...SPXX, fetchedAt: '2026-01-01T00:00:00.000Z' }, BNDX]),
    })
    const b = buildBreakdowns(input, { today: TODAY })

    expect(b.funds.find((f) => f.symbol === 'SPXX')).toMatchObject({ status: 'override', fetchedAt: null, name: 'Sample US Index' })
    expect(b.oldestFundData).toBe(BNDX.fetchedAt)
  })

  it('leaves an asset with a Share of 0 out of every breakdown', () => {
    const input = sample()
    input.assets.push(account({ id: 'zero', displayName: 'Sample zero share', sharePct: 0, currentBalance: 900 }))
    const b = buildBreakdowns(input, { today: TODAY })

    expect(b.total).toBe(3180)
    expect(b.held.flatMap((g) => g.accounts).some((a) => a.label === 'Sample zero share')).toBe(false)
  })

  it('still reads the data of a holding that has only a mix set by the user', () => {
    const input = sample({ fundOverrides: { SPXX: { mix: { stock: 0.5, bond: 0.5, cash: 0 } }, BNDX: { assetClass: AllocationClass.Cash } } })

    expect(holdingSymbols(input)).toEqual(['SPXX'])
  })
})

describe('isFundDataStale', () => {
  it('is stale after 30 days', () => {
    expect(isFundDataStale({ fetchedAt: '2026-11-01T00:00:00.000Z' }, TODAY)).toBe(false) // 30 days
    expect(isFundDataStale({ fetchedAt: '2026-10-31T00:00:00.000Z' }, TODAY)).toBe(true) // 31 days
    expect(isFundDataStale({ fetchedAt: 'not a date' }, TODAY)).toBe(true)
  })
})

describe('holdingSymbols and wantedSymbols', () => {
  it('lists the symbols of open positions in investment accounts, without names, cash equivalents and closed accounts', () => {
    const input = sample()
    input.assets.push(account({ id: 'gone', displayName: 'Sample closed account', closedOn: '2026-01-01' }))
    input.positions.push(
      position('brk', '912345AB1', 100, AssetType.CashEquivalent),
      position('gone', 'OLDX', 100),
      position('btc', 'BTC', 5, AssetType.Crypto),
    )

    expect(holdingSymbols(input).sort()).toEqual(['BNDX', 'SPXX'])
  })

  it('follows a stand-in ticker and skips a holding the user set by hand', () => {
    const input = sample({ fundOverrides: { 'SAMPLE HSA FUND': { proxy: 'vtest' }, BNDX: { assetClass: AllocationClass.Cash } } })

    expect(holdingSymbols(input).sort()).toEqual(['SPXX', 'VTEST'])
  })

  it('leaves out a fund with no public ticker, but not its stand-in', () => {
    const input = sample()
    input.positions.push(position('brk', '12345A678', 100, AssetType.MutualFund), position('brk', '12345A679', 100, AssetType.MutualFund))
    input.fundOverrides['12345A679'] = { proxy: 'VTEST' }

    expect(holdingSymbols(input).sort()).toEqual(['BNDX', 'SPXX', 'VTEST'])
  })

  it('adds the funds that a saved fund of funds holds', () => {
    const parent = profile({
      symbol: 'PRNT',
      category: 'Target-Date 2050',
      holdings: [
        { symbol: 'VSTKX', name: 'Stock fund', weight: 0.6 },
        { symbol: 'VBNDX', name: 'Bond fund', weight: 0.4 },
      ],
    })
    const input = sample({ fundData: profiles([parent]), positions: [position('brk', 'PRNT', 1100, AssetType.MutualFund)] })

    expect(wantedSymbols(input).sort()).toEqual(['PRNT', 'VBNDX', 'VSTKX'])
  })
})

describe('looksLikeTicker', () => {
  it('accepts tickers and rejects names and long codes', () => {
    expect(looksLikeTicker('vtsax')).toBe(true)
    expect(looksLikeTicker('BRK-B')).toBe(true)
    expect(looksLikeTicker('Sample HSA Fund')).toBe(false)
    expect(looksLikeTicker('ABCDEFGHIJKLMNOPQ')).toBe(false)
  })
})

describe('Vestwell accounts', () => {
  it('shows the institution as Vestwell and sorts the 401(k) types by their tax treatment', () => {
    const traditional = account({ id: 'v1', bank: Bank.VESTWELL, type: AccountType.TRADITIONAL401K, currentBalance: 300 })
    const roth = account({ id: 'v2', bank: Bank.VESTWELL, type: AccountType.Roth401K, currentBalance: 200 })

    expect(institutionOf(traditional)).toBe('Vestwell')
    expect(taxTreatmentOf(traditional)).toBe(TaxTreatment.TaxDeferred)
    expect(taxTreatmentOf(roth)).toBe(TaxTreatment.TaxFree)
  })
})
