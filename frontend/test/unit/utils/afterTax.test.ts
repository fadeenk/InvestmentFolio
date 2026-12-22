import { describe, expect, it } from 'vitest'
import { AccountType, AssetKind, Bank, ValuationMode } from '~/types/enums'
import type { AfterTaxSettings, Asset, Debt, Position, TaxLot, Valuation } from '~/types/vault'
import { buildAfterTax } from '~/utils/afterTax'
import type { AfterTaxInput, AfterTaxResult } from '~/utils/afterTax'
import { buildNetWorth } from '~/utils/netWorth'
import { DEFAULT_AFTER_TAX_SETTINGS } from '~/utils/taxDefaults'
import type { NetWorthInput } from '~/utils/netWorth'

const TODAY = '2025-07-01'

function other(id: string, kind: Exclude<AssetKind, AssetKind.Investment | AssetKind.Cash | AssetKind.Crypto>, extra: Partial<Asset> = {}): Asset {
  return {
    id,
    kind,
    displayName: `Sample ${id}`,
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

function account(
  id: string,
  kind: AssetKind.Investment | AssetKind.Cash | AssetKind.Crypto,
  type: AccountType,
  balance: number,
  extra: Record<string, unknown> = {},
): Asset {
  return {
    id,
    kind,
    displayName: `Sample ${id}`,
    ownerId: 'o1',
    sharePct: 100,
    investable: true,
    valuationMode: kind === AssetKind.Cash ? ValuationMode.Typed : ValuationMode.Calculated,
    currency: 'USD',
    closedOn: null,
    notes: '',
    bank: Bank.OTHER,
    type,
    accountNumber: '0000',
    currentBalance: balance,
    cashBalance: 0,
    lastUpdatedAt: `${TODAY}T10:00:00.000Z`,
    ...extra,
  } as Asset
}

function lot(accountId: string, symbol: string, acquiredDate: string, quantity: number, cost: number, extra: Partial<TaxLot> = {}): TaxLot {
  return {
    id: `${accountId}-${symbol}-${acquiredDate}`,
    accountId,
    symbol,
    openingTransactionId: 'tx',
    acquiredDate,
    acquiredPrice: cost / quantity,
    originalQuantity: quantity,
    remainingQuantity: quantity,
    costBasis: cost,
    // The ledger computes a stock lot's value at its purchase price, so it hides the real gain.
    currentValue: cost,
    unrealizedGainLoss: 0,
    unrealizedGainLossPct: 0,
    daysHeld: 0,
    isLongTerm: false,
    isOpen: true,
    isWashSale: false,
    washSaleDisallowedLoss: 0,
    adjustedCostBasis: cost,
    ...extra,
  }
}

function position(accountId: string, symbol: string, currentPrice: number): Position {
  return { id: `${accountId}-${symbol}`, accountId, symbol, currentPrice } as Position
}

function val(itemId: string, value: number): Valuation {
  return { id: `${itemId}-v`, itemId, date: '2025-06-01', value }
}

interface Sample {
  netWorth: NetWorthInput
  tax: AfterTaxInput
}

/** A made-up file with one Asset of each treatment. */
function sample(): Sample {
  const assets: Asset[] = [
    account('cash1', AssetKind.Cash, AccountType.CASH, 1000),
    account('brk', AssetKind.Investment, AccountType.BROKERAGE, 2500),
    account('ira', AssetKind.Investment, AccountType.TRADITIONAL, 10000),
    account('roth', AssetKind.Investment, AccountType.ROTH, 4000),
    account('hsa', AssetKind.Investment, AccountType.HSA, 1000),
    account('coins', AssetKind.Crypto, AccountType.BROKERAGE, 2000),
    other('house', AssetKind.Property),
    other('startup', AssetKind.PrivateInvestment, { investable: true, discountPct: 20 }),
    other('car', AssetKind.Vehicle),
    other('loan', AssetKind.LentOut),
  ]
  const debts: Debt[] = [
    { id: 'mortgage', displayName: 'Sample mortgage', ownerId: 'o1', sharePct: 100, linkedAssetId: 'house', interestRatePct: null, closedOn: null, notes: '' },
  ]
  return {
    netWorth: {
      owners: [{ id: 'o1', name: 'Me' }],
      assets,
      debts,
      valuations: [val('cash1', 1000), val('house', 400000), val('startup', 10000), val('car', 20000), val('loan', 5000), val('mortgage', 300000)],
    },
    tax: {
      positions: [position('brk', 'VTEST', 150), position('coins', 'BTC', 2000)],
      taxLots: [
        // Long term: bought 2023, now 150 a share: gain 500. Short term: bought 2025, gain 250.
        lot('brk', 'VTEST', '2023-01-10', 10, 1000),
        lot('brk', 'VTEST', '2025-03-01', 5, 500),
        // A closed lot never counts.
        lot('brk', 'VTEST', '2020-01-01', 0, 0, { isOpen: false, remainingQuantity: 0 }),
        // Crypto: bought 2024-01-01 for 500, now 2000: gain 1500, long term.
        lot('coins', 'BTC', '2024-01-01', 1, 500),
      ],
    },
  }
}

function run(s: Sample = sample(), settings: AfterTaxSettings = DEFAULT_AFTER_TAX_SETTINGS): AfterTaxResult {
  return buildAfterTax(buildNetWorth(s.netWorth, TODAY, TODAY), s.tax, settings, TODAY)
}

function row(result: AfterTaxResult, id: string) {
  const found = result.rows.find((r) => r.assetId === id)
  if (!found) throw new Error(`No row for ${id}`)
  return found
}

describe('buildAfterTax: accounts', () => {
  it('does not tax a cash account', () => {
    expect(row(run(), 'cash1')).toMatchObject({ counted: 1000, tax: 0, afterTax: 1000, basis: 'none' })
  })

  it('taxes the unrealized gain of a brokerage account by term, from the Position price', () => {
    // 500 long term × 15% + 250 short term × 24% = 75 + 60.
    expect(row(run(), 'brk')).toMatchObject({ counted: 2500, tax: 135, afterTax: 2365, basis: 'gains', basisLabel: 'Tax on unrealized gains' })
  })

  it('uses the lot value when the account has no Position for the symbol', () => {
    const s = sample()
    s.tax.positions = []
    s.tax.taxLots = [lot('brk', 'VTEST', '2023-01-10', 10, 1000, { currentValue: 1800 })]
    expect(row(run(s), 'brk')).toMatchObject({ tax: 120, basis: 'gains' })
  })

  it('offsets a short-term loss against a long-term gain', () => {
    const s = sample()
    s.tax.positions = [position('brk', 'VTEST', 150), position('brk', 'LOSS', 70)]
    // Long term +500, short term +250 on VTEST; a short-term lot of LOSS: 10 × 70 − 1300 = −600.
    s.tax.taxLots = [lot('brk', 'VTEST', '2023-01-10', 10, 1000), lot('brk', 'VTEST', '2025-03-01', 5, 500), lot('brk', 'LOSS', '2025-02-01', 10, 1300)]
    // Short term: 250 − 600 = −350 offsets the long-term 500, leaving 150 × 15%.
    expect(row(run(s), 'brk').tax).toBe(22.5)
  })

  it('offsets a long-term loss against a short-term gain', () => {
    const s = sample()
    s.tax.positions = [position('brk', 'VTEST', 150), position('brk', 'LOSS', 70)]
    s.tax.taxLots = [lot('brk', 'VTEST', '2025-03-01', 5, 500), lot('brk', 'LOSS', '2022-02-01', 10, 800)]
    // Short term +250, long term 700 − 800 = −100: 150 × 24%.
    expect(row(run(s), 'brk').tax).toBe(36)
  })

  it('gives no refund for a net loss', () => {
    const s = sample()
    s.tax.positions = [position('brk', 'LOSS', 70)]
    s.tax.taxLots = [lot('brk', 'LOSS', '2022-02-01', 10, 1300)]
    expect(row(run(s), 'brk')).toMatchObject({ tax: 0, afterTax: 2500 })
  })

  it('treats a lot held 365 days as short term and 366 days as long term (stock rule)', () => {
    const s = sample()
    s.tax.positions = [position('brk', 'VTEST', 200)]
    // Gain of 100 on each lot.
    s.tax.taxLots = [lot('brk', 'VTEST', '2024-07-01', 1, 100)]
    expect(row(run(s), 'brk').tax).toBe(24)
    s.tax.taxLots = [lot('brk', 'VTEST', '2024-06-30', 1, 100)]
    expect(row(run(s), 'brk').tax).toBe(15)
  })

  it('shows "No tax lots" and no tax for a taxable account without lots', () => {
    const s = sample()
    s.tax.taxLots = s.tax.taxLots.filter((l) => l.accountId !== 'brk')
    expect(row(run(s), 'brk')).toMatchObject({ tax: 0, afterTax: 2500, basis: 'no-lots', basisLabel: 'No tax lots' })
  })

  it('counts the value of shares whose cost is missing, and no gain for them', () => {
    const known = lot('brk', 'ABCD', '2025-06-01', 10, 900)
    const missing = lot('brk', 'ABCD', '2025-06-02', 10, 0, { costMissing: true })
    const s = sample()
    s.tax = { positions: [position('brk', 'ABCD', 100)], taxLots: [known, missing] }

    // Only the 10 shares with a known cost have a gain: 100 at 24%.
    expect(row(run(s), 'brk')).toMatchObject({ counted: 2500, tax: 24, afterTax: 2476, basisLabel: 'Tax on known gains; cost missing for some shares' })

    s.tax.taxLots = [missing]
    expect(row(run(s), 'brk')).toMatchObject({ tax: 0, afterTax: 2500, basis: 'cost-missing' })
  })

  it('taxes crypto gains from its lots', () => {
    expect(row(run(), 'coins')).toMatchObject({ tax: 225, afterTax: 1775, basis: 'gains' })
  })

  it('uses the crypto holding rule: after the first anniversary only', () => {
    const s = sample()
    // Bought 2024-07-01: sold (valued) on 2025-07-01 is not after the anniversary, so it is short term.
    s.tax.taxLots = [lot('coins', 'BTC', '2024-07-01', 1, 500)]
    expect(row(run(s), 'coins').tax).toBe(360)
  })

  it('taxes the whole balance of a traditional account at the income rate', () => {
    expect(row(run(), 'ira')).toMatchObject({ tax: 2200, afterTax: 7800, basis: 'income' })
  })

  it('does not tax Roth or HSA accounts', () => {
    expect(row(run(), 'roth')).toMatchObject({ tax: 0, afterTax: 4000, basis: 'none' })
    expect(row(run(), 'hsa')).toMatchObject({ tax: 0, afterTax: 1000, basis: 'none' })
  })

  it('uses the rates of the file', () => {
    const settings: AfterTaxSettings = { longTermRatePct: 0, shortTermRatePct: 50, incomeRatePct: 10, propertySaleCostPct: 5 }
    const result = run(sample(), settings)
    expect(row(result, 'brk').tax).toBe(125)
    expect(row(result, 'ira').tax).toBe(1000)
    expect(row(result, 'house').tax).toBe(20000)
  })
})

describe('buildAfterTax: other kinds', () => {
  it('takes the sale cost off a property', () => {
    expect(row(run(), 'house')).toMatchObject({ counted: 400000, tax: 32000, afterTax: 368000, basis: 'sale-cost' })
  })

  it('takes the discount of the item off a private investment', () => {
    expect(row(run(), 'startup')).toMatchObject({ tax: 2000, afterTax: 8000, basis: 'discount' })
  })

  it('takes nothing off a private investment with no discount set', () => {
    const s = sample()
    s.netWorth.assets = s.netWorth.assets.map((a) => (a.id === 'startup' ? ({ ...a, discountPct: undefined } as Asset) : a))
    expect(row(run(s), 'startup')).toMatchObject({ tax: 0, afterTax: 10000, basis: 'none' })
  })

  it('takes nothing off a vehicle', () => {
    expect(row(run(), 'car')).toMatchObject({ tax: 0, afterTax: 20000, basis: 'none' })
  })

  it('applies the Share to the cost', () => {
    const s = sample()
    s.netWorth.assets = s.netWorth.assets.map((a) => (a.id === 'house' ? ({ ...a, sharePct: 50 } as Asset) : a))
    expect(row(run(s), 'house')).toMatchObject({ counted: 200000, tax: 16000, afterTax: 184000 })
  })
})

describe('buildAfterTax: totals', () => {
  it('adds up the counted Assets after tax and reduces them by the Debts', () => {
    const result = run()

    expect(result.assetTotal).toBe(450500)
    expect(result.afterTaxAssetTotal).toBe(413940)
    expect(result.totalTax).toBe(36560)
    expect(result.debtTotal).toBe(300000)
    expect(result.afterTaxNetWorth).toBe(113940)
  })

  it('adds up the investable Assets after tax', () => {
    expect(run().afterTaxInvestable).toBe(25940)
  })

  it('lists an Asset shown under the total but leaves it out of the totals', () => {
    const result = run()

    expect(row(result, 'loan')).toMatchObject({ belowTotal: true, counted: 5000, afterTax: 5000 })
    expect(result.assetTotal).toBe(450500)
  })

  it('leaves out a closed Asset', () => {
    const s = sample()
    s.netWorth.assets = s.netWorth.assets.map((a) => (a.id === 'car' ? ({ ...a, closedOn: '2025-05-01' } as Asset) : a))
    const result = run(s)

    expect(result.rows.find((r) => r.assetId === 'car')).toBeUndefined()
    expect(result.assetTotal).toBe(430500)
  })

  it('keeps a negative value as it is and takes nothing off it', () => {
    const s = sample()
    s.netWorth.valuations = s.netWorth.valuations.map((v) => (v.itemId === 'cash1' ? { ...v, value: -500 } : v))
    const result = run(s)

    expect(row(result, 'cash1')).toMatchObject({ counted: -500, tax: 0, afterTax: -500 })
    expect(result.totalTax).toBe(36560)
  })

  it('never takes more than the value', () => {
    const settings: AfterTaxSettings = { longTermRatePct: 100, shortTermRatePct: 100, incomeRatePct: 100, propertySaleCostPct: 100 }
    for (const r of run(sample(), settings).rows) expect(r.afterTax).toBeGreaterThanOrEqual(0)
  })

  it('with every rate at 0, the after-tax figures equal the market figures', () => {
    const settings: AfterTaxSettings = { longTermRatePct: 0, shortTermRatePct: 0, incomeRatePct: 0, propertySaleCostPct: 0 }
    const result = run(sample(), { ...settings })
    const s = sample()
    s.netWorth.assets = s.netWorth.assets.map((a) => (a.id === 'startup' ? ({ ...a, discountPct: 0 } as Asset) : a))
    const zero = run(s, settings)

    expect(zero.afterTaxAssetTotal).toBe(zero.assetTotal)
    expect(result.totalTax).toBe(2000)
  })
})
