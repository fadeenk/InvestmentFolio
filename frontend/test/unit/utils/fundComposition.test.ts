import { describe, expect, it } from 'vitest'
import { AllocationClass, AssetType, CompanySize, Region, Sector } from '~/types/enums'
import type { FundOverride, FundProfile } from '~/types/vault'
import { compose, isFundOfFunds, lookThroughSymbols, normalizeSymbol } from '~/utils/fundComposition'
import type { Composition } from '~/utils/fundComposition'
import { profile, profiles } from '../../helpers/allocation'

function ctx(list: FundProfile[], overrides: Record<string, FundOverride> = {}) {
  return { profiles: profiles(list), overrides }
}

function total(bucket: Record<string, number>): number {
  return Object.values(bucket).reduce((a, b) => a + b, 0)
}

function expectClasses(c: Composition, expected: Partial<Record<AllocationClass, number>>): void {
  for (const [cls, fraction] of Object.entries(expected)) expect(c.classes[cls] ?? 0).toBeCloseTo(fraction, 6)
  expect(total(c.classes)).toBeCloseTo(1, 6)
}

describe('compose: funds', () => {
  it('splits a US large-blend fund by its mix, with size and sector', () => {
    const c = compose(
      'SPXX',
      ctx([
        profile({
          symbol: 'SPXX',
          category: 'Large Blend',
          mix: { stock: 0.98, bond: 0, cash: 0.02, other: 0 },
          sectors: { [Sector.Technology]: 0.6, [Sector.Healthcare]: 0.4 },
        }),
      ]),
      AssetType.ETF,
    )

    expectClasses(c, { [AllocationClass.UsStocks]: 0.98, [AllocationClass.Cash]: 0.02 })
    expect(c.region[Region.Us]).toBeCloseTo(0.98)
    expect(c.size[CompanySize.Large]).toBeCloseTo(0.98)
    expect(c.sector[Sector.Technology]).toBeCloseTo(0.588)
    expect(c.sector[Sector.Healthcare]).toBeCloseTo(0.392)
  })

  it('puts a foreign large-blend fund in International stocks, developed', () => {
    const c = compose('FORX', ctx([profile({ symbol: 'FORX', category: 'Foreign Large Blend', mix: { stock: 1, bond: 0, cash: 0, other: 0 } })]), AssetType.ETF)

    expectClasses(c, { [AllocationClass.IntlStocks]: 1 })
    expect(c.region[Region.Developed]).toBeCloseTo(1)
    expect(c.region[Region.Us]).toBeUndefined()
  })

  it('puts an emerging markets fund in International stocks, emerging', () => {
    const c = compose(
      'EMGX',
      ctx([profile({ symbol: 'EMGX', category: 'Diversified Emerging Mkts', mix: { stock: 1, bond: 0, cash: 0, other: 0 } })]),
      AssetType.ETF,
    )

    expectClasses(c, { [AllocationClass.IntlStocks]: 1 })
    expect(c.region[Region.Emerging]).toBeCloseTo(1)
  })

  it('counts a real estate fund as Real estate and keeps it out of the stock details', () => {
    const c = compose('REAL', ctx([profile({ symbol: 'REAL', category: 'Real Estate', mix: { stock: 0.99, bond: 0, cash: 0.01, other: 0 } })]), AssetType.ETF)

    expectClasses(c, { [AllocationClass.RealEstate]: 1 })
    expect(total(c.region)).toBe(0)
    expect(total(c.sector)).toBe(0)
  })

  it('counts a commodity fund as Commodities although its mix says other', () => {
    const c = compose('GOLD', ctx([profile({ symbol: 'GOLD', category: 'Commodities Focused', mix: { stock: 0, bond: 0, cash: 0, other: 1 } })]), AssetType.ETF)

    expectClasses(c, { [AllocationClass.Commodities]: 1 })
  })

  it('splits a bond fund into Bonds and Cash with no stock details', () => {
    const c = compose(
      'BOND',
      ctx([profile({ symbol: 'BOND', category: 'Intermediate Core Bond', mix: { stock: 0, bond: 0.95, cash: 0.05, other: 0 } })]),
      AssetType.MutualFund,
    )

    expectClasses(c, { [AllocationClass.Bonds]: 0.95, [AllocationClass.Cash]: 0.05 })
    expect(total(c.region)).toBe(0)
  })

  it('leaves stock with no known region as not classified', () => {
    const c = compose(
      'ODDX',
      ctx([profile({ symbol: 'ODDX', category: 'Strange New Category', mix: { stock: 1, bond: 0, cash: 0, other: 0 } })]),
      AssetType.ETF,
    )

    expectClasses(c, { [AllocationClass.Unclassified]: 1 })
    expect(total(c.region)).toBe(0)
  })

  it('scales a mix that does not add up to 1', () => {
    const c = compose('HALF', ctx([profile({ symbol: 'HALF', category: 'Large Blend', mix: { stock: 0.45, bond: 0.45, cash: 0, other: 0 } })]), AssetType.ETF)

    expectClasses(c, { [AllocationClass.UsStocks]: 0.5, [AllocationClass.Bonds]: 0.5 })
  })

  it('counts the other part of a mix as Other', () => {
    const c = compose('MISC', ctx([profile({ symbol: 'MISC', category: 'Large Blend', mix: { stock: 0.9, bond: 0, cash: 0, other: 0.1 } })]), AssetType.ETF)

    expectClasses(c, { [AllocationClass.UsStocks]: 0.9, [AllocationClass.Other]: 0.1 })
  })

  it('uses the asset type when the fund has no mix', () => {
    const c = compose('NOMX', ctx([profile({ symbol: 'NOMX', category: 'Intermediate Core Bond' })]), AssetType.Bond)

    expectClasses(c, { [AllocationClass.Bonds]: 1 })
  })
})

describe('compose: single stocks', () => {
  it('puts a US stock in US stocks with size from market value and its sector', () => {
    const c = compose(
      'SAMP',
      ctx([profile({ symbol: 'SAMP', quoteType: 'EQUITY', sector: Sector.Technology, country: 'United States', marketCap: 300e9 })]),
      AssetType.Stock,
    )

    expectClasses(c, { [AllocationClass.UsStocks]: 1 })
    expect(c.size[CompanySize.Large]).toBe(1)
    expect(c.sector[Sector.Technology]).toBe(1)
  })

  it('puts a German mid-size stock in International stocks, developed, mid', () => {
    const c = compose(
      'DEUX',
      ctx([profile({ symbol: 'DEUX', quoteType: 'EQUITY', sector: Sector.Industrials, country: 'Germany', marketCap: 5e9 })]),
      AssetType.Stock,
    )

    expectClasses(c, { [AllocationClass.IntlStocks]: 1 })
    expect(c.region[Region.Developed]).toBe(1)
    expect(c.size[CompanySize.Mid]).toBe(1)
  })

  it('puts an Indian stock in the emerging region, with size unknown when there is no market value', () => {
    const c = compose('INDX', ctx([profile({ symbol: 'INDX', quoteType: 'EQUITY', sector: Sector.Energy, country: 'India' })]), AssetType.Stock)

    expect(c.region[Region.Emerging]).toBe(1)
    expect(c.size.unknown).toBe(1)
  })

  it('counts a real estate stock as Real estate', () => {
    const c = compose(
      'REIT',
      ctx([profile({ symbol: 'REIT', quoteType: 'EQUITY', sector: Sector.RealEstate, country: 'United States', marketCap: 40e9 })]),
      AssetType.Stock,
    )

    expectClasses(c, { [AllocationClass.RealEstate]: 1 })
  })

  it('does not classify a stock with no country', () => {
    const c = compose('NOCO', ctx([profile({ symbol: 'NOCO', quoteType: 'EQUITY', sector: Sector.Utilities, marketCap: 40e9 })]), AssetType.Stock)

    expectClasses(c, { [AllocationClass.Unclassified]: 1 })
  })
})

describe('compose: a mix on a single stock', () => {
  it('uses the mix the user set instead of the stock rules', () => {
    const list = [profile({ symbol: 'SAMP', quoteType: 'EQUITY', sector: Sector.Technology, country: 'United States', marketCap: 300e9 })]
    const c = compose('SAMP', ctx(list, { SAMP: { mix: { stock: 0.5, bond: 0.5, cash: 0 } } }), AssetType.Stock)

    // The stock part keeps the country, size and sector of the stock.
    expectClasses(c, { [AllocationClass.UsStocks]: 0.5, [AllocationClass.Bonds]: 0.5 })
    expect(c.size[CompanySize.Large]).toBeCloseTo(0.5)
    expect(c.sector[Sector.Technology]).toBeCloseTo(0.5)
  })

  it('lets the user region win over the country of the stock', () => {
    const list = [profile({ symbol: 'SAMP', quoteType: 'EQUITY', sector: Sector.Technology, country: 'United States', marketCap: 300e9 })]
    const c = compose('SAMP', ctx(list, { SAMP: { mix: { stock: 1, bond: 0, cash: 0 }, region: Region.Emerging } }), AssetType.Stock)

    expectClasses(c, { [AllocationClass.IntlStocks]: 1 })
    expect(c.region[Region.Emerging]).toBeCloseTo(1)
  })
})

describe('compose: no data', () => {
  it('uses the asset type', () => {
    const none = ctx([])
    expectClasses(compose('BOND1', none, AssetType.Bond), { [AllocationClass.Bonds]: 1 })
    expectClasses(compose('912345AB1', none, AssetType.CashEquivalent), { [AllocationClass.Cash]: 1 })
    expectClasses(compose('BTC', none, AssetType.Crypto), { [AllocationClass.Crypto]: 1 })
    expectClasses(compose('SAMPLE FUND', none, AssetType.MutualFund), { [AllocationClass.Unclassified]: 1 })
    expectClasses(compose('SAMPLE FUND', none, null), { [AllocationClass.Unclassified]: 1 })
  })
})

describe('compose: user overrides', () => {
  it('lets a region and size fill a fund whose category is not in the table', () => {
    const list = [profile({ symbol: 'ODDX', category: 'Strange New Category', mix: { stock: 1, bond: 0, cash: 0, other: 0 } })]
    const c = compose('ODDX', ctx(list, { ODDX: { region: Region.Emerging, size: CompanySize.Small } }), AssetType.ETF)

    expectClasses(c, { [AllocationClass.IntlStocks]: 1 })
    expect(c.region[Region.Emerging]).toBeCloseTo(1)
    expect(c.size[CompanySize.Small]).toBeCloseTo(1)
  })

  it('puts the whole holding in the class the user chose, over Yahoo data', () => {
    const list = [profile({ symbol: 'SPXX', category: 'Large Blend', mix: { stock: 1, bond: 0, cash: 0, other: 0 } })]
    const c = compose('SPXX', ctx(list, { SPXX: { assetClass: AllocationClass.Bonds } }), AssetType.ETF)

    expectClasses(c, { [AllocationClass.Bonds]: 1 })
  })

  it('sets a holding with no data from a mix and a region', () => {
    const c = compose(
      'SAMPLE FUND',
      ctx([], { 'SAMPLE FUND': { mix: { stock: 60, bond: 40, cash: 0 }, region: Region.Us, size: CompanySize.Large } }),
      AssetType.MutualFund,
    )

    expectClasses(c, { [AllocationClass.UsStocks]: 0.6, [AllocationClass.Bonds]: 0.4 })
    expect(c.size[CompanySize.Large]).toBeCloseTo(0.6)
    expect(c.sector.unknown).toBeCloseTo(0.6)
  })

  it('uses the data of a stand-in fund for a holding with no ticker', () => {
    const list = [profile({ symbol: 'SPXX', category: 'Large Blend', mix: { stock: 1, bond: 0, cash: 0, other: 0 } })]
    const c = compose('Sample HSA Fund', ctx(list, { 'SAMPLE HSA FUND': { proxy: 'spxx' } }), AssetType.MutualFund)

    expectClasses(c, { [AllocationClass.UsStocks]: 1 })
  })

  it('finds the override of a symbol typed in lower case', () => {
    const c = compose(' fund one ', ctx([], { 'FUND ONE': { assetClass: AllocationClass.Cash } }), AssetType.MutualFund)

    expectClasses(c, { [AllocationClass.Cash]: 1 })
  })
})

describe('compose: funds of funds', () => {
  const stock = profile({ symbol: 'STKX', quoteType: 'MUTUALFUND', category: 'Large Blend', mix: { stock: 1, bond: 0, cash: 0, other: 0 } })
  const intl = profile({ symbol: 'INTX', quoteType: 'MUTUALFUND', category: 'Foreign Large Blend', mix: { stock: 1, bond: 0, cash: 0, other: 0 } })
  const bond = profile({ symbol: 'BNDX', quoteType: 'MUTUALFUND', category: 'Intermediate Core Bond', mix: { stock: 0, bond: 1, cash: 0, other: 0 } })
  const parent = (holdings: FundProfile['holdings'], category: string | null = 'Target-Date 2050') =>
    profile({ symbol: 'PRNT', quoteType: 'MUTUALFUND', category, mix: { stock: 0.9, bond: 0.1, cash: 0, other: 0 }, holdings })

  it('looks through to the funds it holds', () => {
    const holdings = [
      { symbol: 'STKX', name: 'Stock fund', weight: 0.6 },
      { symbol: 'INTX', name: 'International fund', weight: 0.3 },
      { symbol: 'BNDX', name: 'Bond fund', weight: 0.1 },
    ]
    const c = compose('PRNT', ctx([parent(holdings), stock, intl, bond]), AssetType.MutualFund)

    expectClasses(c, { [AllocationClass.UsStocks]: 0.6, [AllocationClass.IntlStocks]: 0.3, [AllocationClass.Bonds]: 0.1 })
    expect(c.region[Region.Us]).toBeCloseTo(0.6)
    expect(c.region[Region.Developed]).toBeCloseTo(0.3)
  })

  it('looks through a fund of funds that has no category, by its mutual fund tickers', () => {
    // A mutual fund ticker has four letters and an X.
    const holdings = [
      { symbol: 'VSTKX', name: 'Stock fund', weight: 0.7 },
      { symbol: 'VBNDX', name: 'Bond fund', weight: 0.3 },
    ]
    const stockFund = { ...stock, symbol: 'VSTKX' }
    const bondFund = { ...bond, symbol: 'VBNDX' }
    const c = compose('PRNT', ctx([parent(holdings, null), stockFund, bondFund]), AssetType.MutualFund)

    expectClasses(c, { [AllocationClass.UsStocks]: 0.7, [AllocationClass.Bonds]: 0.3 })
  })

  it('keeps the fund as one holding when the funds it holds cover less than half', () => {
    const c = compose('PRNT', ctx([parent([{ symbol: 'STKX', name: 'Stock fund', weight: 0.3 }]), stock]), AssetType.MutualFund)

    // The target-date blend: 65% of the stock part is US.
    expectClasses(c, { [AllocationClass.UsStocks]: 0.9 * 0.65, [AllocationClass.IntlStocks]: 0.9 * 0.35, [AllocationClass.Bonds]: 0.1 })
  })

  it('keeps what the holdings do not cover as the fund itself', () => {
    const c = compose('PRNT', ctx([parent([{ symbol: 'STKX', name: 'Stock fund', weight: 0.6 }]), stock]), AssetType.MutualFund)

    // 0.6 in the stock fund (US 1.0) and 0.4 as the fund's own composition (bonds 0.1 of it).
    expect(c.classes[AllocationClass.Bonds]).toBeCloseTo(0.4 * 0.1)
    expect(c.classes[AllocationClass.UsStocks]).toBeCloseTo(0.6 + 0.4 * 0.9 * 0.65)
    expect(total(c.classes)).toBeCloseTo(1)
  })

  it('does not look through when the user turns it off', () => {
    const holdings = [
      { symbol: 'STKX', name: 'Stock fund', weight: 0.6 },
      { symbol: 'BNDX', name: 'Bond fund', weight: 0.4 },
    ]
    const c = compose('PRNT', ctx([parent(holdings), stock, bond], { PRNT: { lookThrough: false } }), AssetType.MutualFund)

    expect(c.classes[AllocationClass.Bonds]).toBeCloseTo(0.1)
  })

  it('does not look through a fund with a class or a mix set by the user', () => {
    const holdings = [{ symbol: 'BNDX', name: 'Bond fund', weight: 1 }]
    const c = compose('PRNT', ctx([parent(holdings), bond], { PRNT: { mix: { stock: 1, bond: 0, cash: 0 } } }), AssetType.MutualFund)

    expect(c.classes[AllocationClass.Bonds]).toBeUndefined()
  })

  it('ignores holdings that are single stocks', () => {
    const apple = profile({ symbol: 'APLX', quoteType: 'EQUITY', sector: Sector.Technology, country: 'United States', marketCap: 1e12 })
    const c = compose('PRNT', ctx([parent([{ symbol: 'APLX', name: 'Sample Inc', weight: 0.9 }]), apple]), AssetType.MutualFund)

    expect(c.classes[AllocationClass.Bonds]).toBeCloseTo(0.1)
  })

  it('stops when funds hold each other', () => {
    const a = profile({
      symbol: 'AAAAX',
      quoteType: 'MUTUALFUND',
      category: 'Target-Date 2040',
      mix: { stock: 1, bond: 0, cash: 0, other: 0 },
      holdings: [{ symbol: 'BBBBX', name: 'B', weight: 1 }],
    })
    const b = profile({
      symbol: 'BBBBX',
      quoteType: 'MUTUALFUND',
      category: 'Target-Date 2040',
      mix: { stock: 1, bond: 0, cash: 0, other: 0 },
      holdings: [{ symbol: 'AAAAX', name: 'A', weight: 1 }],
    })

    expect(total(compose('AAAAX', ctx([a, b]), AssetType.MutualFund).classes)).toBeCloseTo(1)
  })
})

describe('isFundOfFunds and lookThroughSymbols', () => {
  const funds = (symbols: string[], weight = 0.25) => symbols.map((symbol) => ({ symbol, name: symbol, weight }))

  it('is true for a target-date category', () => {
    expect(isFundOfFunds(profile({ symbol: 'TDFX', category: 'Target-Date 2045' }))).toBe(true)
  })

  it('is true for a few mutual fund tickers that fill the fund', () => {
    expect(isFundOfFunds(profile({ symbol: 'LIFX', holdings: funds(['VAAAX', 'VBBBX', 'VCCCX', 'VDDDX']) }))).toBe(true)
  })

  it('is false when the holdings are stocks, when they fill less than 90%, and for a single stock', () => {
    expect(isFundOfFunds(profile({ symbol: 'ETFX', holdings: funds(['AAPL', 'MSFT', 'NVDA', 'AMZN']) }))).toBe(false)
    expect(isFundOfFunds(profile({ symbol: 'PARX', holdings: funds(['VAAAX', 'VBBBX'], 0.1) }))).toBe(false)
    expect(isFundOfFunds(profile({ symbol: 'SAMP', quoteType: 'EQUITY', category: 'Target-Date 2045' }))).toBe(false)
  })

  it('lists the holdings of a fund of funds, and none for a fund with many holdings', () => {
    const few = profile({ symbol: 'TDFX', category: 'Target-Date 2045', holdings: funds(['vaaax', 'VBBBX']) })
    expect(lookThroughSymbols(few)).toEqual(['VAAAX', 'VBBBX'])

    const many = profile({
      symbol: 'TDFX',
      category: 'Allocation--50% to 70% Equity',
      holdings: funds(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9'], 0.1),
    })
    expect(lookThroughSymbols(many)).toEqual([])
  })

  it('follows the user choice', () => {
    const plain = profile({ symbol: 'ETFX', holdings: funds(['VAAAX']) })
    expect(lookThroughSymbols(plain, { lookThrough: true })).toEqual(['VAAAX'])
    const target = profile({ symbol: 'TDFX', category: 'Target-Date 2045', holdings: funds(['VAAAX']) })
    expect(lookThroughSymbols(target, { lookThrough: false })).toEqual([])
  })
})

describe('normalizeSymbol', () => {
  it('trims and upper-cases', () => {
    expect(normalizeSymbol('  vtsax ')).toBe('VTSAX')
  })
})
