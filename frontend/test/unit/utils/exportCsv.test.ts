import { describe, expect, it } from 'vitest'
import { AccountType, AssetKind, Bank, Metal, ValuationMode, WeightUnit } from '~/types/enums'
import type { Asset, Debt, Valuation } from '~/types/vault'
import { buildAfterTax } from '~/utils/afterTax'
import { buildItemsCsv, buildValuationsCsv, toCsv } from '~/utils/exportCsv'
import { buildNetWorth } from '~/utils/netWorth'
import { DEFAULT_AFTER_TAX_SETTINGS } from '~/utils/taxDefaults'
import type { NetWorthInput } from '~/utils/netWorth'

const TODAY = '2025-07-01'

function lines(csv: string): string[] {
  return csv.split('\r\n').filter((l) => l !== '')
}

describe('toCsv', () => {
  it('joins cells with commas and rows with CRLF, with a final line end', () => {
    expect(
      toCsv([
        ['a', 'b'],
        [1, 2.5],
      ]),
    ).toBe('a,b\r\n1,2.5\r\n')
  })

  it('quotes a cell with a comma, a quote or a line break, and doubles the quotes', () => {
    expect(toCsv([['a,b', 'say "hi"', 'two\nlines']])).toBe('"a,b","say ""hi""","two\nlines"\r\n')
  })

  it('writes booleans as Yes and No, and null as an empty cell', () => {
    expect(toCsv([[true, false, null]])).toBe('Yes,No,\r\n')
  })

  it.each(['=SUM(A1:A2)', '+1', '-1', '@cmd', '\tx', '\rx'])('puts an apostrophe before the text %j so a spreadsheet does not run it', (text) => {
    const out = toCsv([[text]])
    expect(out.startsWith(`'${text}`) || out.startsWith(`"'${text}`)).toBe(true)
  })

  it('also guards text that starts with a space before the formula character', () => {
    expect(toCsv([[' =1+1']])).toBe("' =1+1\r\n")
  })

  it('does not change a negative number', () => {
    expect(toCsv([[-5]])).toBe('-5\r\n')
  })

  it('writes a number that is not finite as an empty cell', () => {
    expect(toCsv([[Number.NaN, Number.POSITIVE_INFINITY]])).toBe(',\r\n')
  })
})

function sample(): NetWorthInput {
  const assets: Asset[] = [
    {
      id: 'brk',
      kind: AssetKind.Investment,
      displayName: 'Sample brokerage',
      ownerId: 'o1',
      sharePct: 100,
      investable: true,
      valuationMode: ValuationMode.Typed,
      currency: 'USD',
      closedOn: null,
      notes: '',
      bank: Bank.OTHER,
      type: AccountType.BROKERAGE,
      accountNumber: '123456789',
      currentBalance: 0,
      cashBalance: 0,
      lastUpdatedAt: '2025-01-01T00:00:00.000Z',
    },
    {
      id: 'house',
      kind: AssetKind.Property,
      displayName: 'Sample house, "main"',
      ownerId: 'o1',
      sharePct: 50,
      investable: false,
      valuationMode: ValuationMode.Typed,
      currency: 'USD',
      closedOn: null,
      notes: '=HYPERLINK("x")',
    },
    {
      id: 'loan',
      kind: AssetKind.LentOut,
      displayName: 'Sample loan',
      ownerId: 'o1',
      sharePct: 100,
      investable: false,
      valuationMode: ValuationMode.Typed,
      currency: 'USD',
      closedOn: null,
      notes: '',
    },
    {
      id: 'sold',
      kind: AssetKind.Vehicle,
      displayName: 'Sample sold car',
      ownerId: 'o1',
      sharePct: 100,
      investable: false,
      valuationMode: ValuationMode.Typed,
      currency: 'USD',
      closedOn: '2025-02-01',
      notes: '',
    },
  ]
  const debts: Debt[] = [
    { id: 'mortgage', displayName: 'Sample mortgage', ownerId: 'o1', sharePct: 100, linkedAssetId: 'house', interestRatePct: 2.625, closedOn: null, notes: '' },
  ]
  const valuations: Valuation[] = [
    { id: 'v1', itemId: 'brk', date: '2025-06-01', value: 1000 },
    { id: 'v2', itemId: 'house', date: '2025-06-01', value: 400000 },
    { id: 'v3', itemId: 'loan', date: '2025-06-01', value: 500 },
    { id: 'v4', itemId: 'mortgage', date: '2025-06-01', value: 300000 },
    { id: 'v5', itemId: 'sold', date: '2024-12-01', value: 9000, note: 'before sale' },
  ]
  return { owners: [{ id: 'o1', name: 'Me' }], assets, debts, valuations }
}

function csvFor(input: NetWorthInput): string {
  const snapshot = buildNetWorth(input, TODAY, TODAY)
  const afterTax = buildAfterTax(snapshot, { positions: [], taxLots: [] }, DEFAULT_AFTER_TAX_SETTINGS, TODAY)
  return buildItemsCsv(snapshot, afterTax)
}

describe('buildItemsCsv', () => {
  it('has a header and one row for each Asset and Debt', () => {
    const rows = lines(csvFor(sample()))

    expect(rows[0]).toBe(
      'Type,Kind,Name,Owner,Share %,Investable,In total,Market value,Counted value,After-tax counted value,Value date,Closed on,Interest rate %,Metal,Purity %,Weight (g),Bought on,Cost,Sold price,Net,Notes',
    )
    expect(rows).toHaveLength(1 + 4 + 1)
  })

  it('writes value, counted value (value × Share) and after-tax value of an Asset', () => {
    const rows = lines(csvFor(sample()))

    // Half of a house worth 400,000 counts 200,000; the sale cost of 8% leaves 184,000. A note that starts with = gets an apostrophe.
    expect(rows).toContain('Asset,Property,"Sample house, ""main""",Me,50,No,Yes,400000,200000,184000,2025-06-01,,,,,,,,,,"\'=HYPERLINK(""x"")"')
  })

  it('marks an Asset shown under the total or closed as not in the total, and leaves the after-tax value of a closed Asset empty', () => {
    const rows = lines(csvFor(sample()))

    expect(rows).toContain('Asset,Money lent out,Sample loan,Me,100,No,No,500,500,500,2025-06-01,,,,,,,,,,')
    expect(rows).toContain('Asset,Vehicle,Sample sold car,Me,100,No,No,0,0,,,2025-02-01,,,,,,,,,')
  })

  it('writes a Debt with its balance', () => {
    expect(lines(csvFor(sample()))).toContain('Debt,Debt,Sample mortgage,Me,100,No,Yes,300000,300000,,2025-06-01,,2.625,,,,,,,,')
  })

  it('marks a closed Debt as not in the total', () => {
    const input = sample()
    input.debts.push({
      id: 'old',
      displayName: 'Sample paid-off loan',
      ownerId: 'o1',
      sharePct: 100,
      linkedAssetId: null,
      interestRatePct: null,
      closedOn: '2025-03-01',
      notes: '',
    })

    expect(lines(csvFor(input))).toContain('Debt,Debt,Sample paid-off loan,Me,100,No,No,0,0,,,2025-03-01,,,,,,,,,')
  })

  it('leaves out account numbers', () => {
    expect(csvFor(sample())).not.toContain('123456789')
  })

  it('works with no after-tax result', () => {
    const csv = buildItemsCsv(buildNetWorth(sample(), TODAY, TODAY), null)

    expect(lines(csv)).toContain('Asset,Property,"Sample house, ""main""",Me,50,No,Yes,400000,200000,,2025-06-01,,,,,,,,,,"\'=HYPERLINK(""x"")"')
  })

  it('writes the metal, purchase, sale and net of jewelry', () => {
    const input = sample()
    const jewelry = (id: string, displayName: string, extra: Partial<Asset>): Asset =>
      ({
        id,
        kind: AssetKind.PreciousMetals,
        displayName,
        ownerId: 'o1',
        sharePct: 100,
        investable: false,
        valuationMode: ValuationMode.Calculated,
        currency: 'USD',
        closedOn: null,
        notes: '',
        ...extra,
      }) as Asset
    input.assets.push(
      jewelry('ring', 'Sample ring', {
        metal: { metal: Metal.Gold, weight: 10, unit: WeightUnit.Gram, purityPct: 87.5 },
        purchasedOn: '2020-03-01',
        purchaseCost: 600,
      }),
      jewelry('chain', 'Sample sold chain', { valuationMode: ValuationMode.Typed, closedOn: '2025-01-10', purchaseCost: 900, soldPrice: 1250 }),
    )
    // 3110.34768 per troy ounce is 100 per gram of pure gold, so the ring is worth 875.
    const snapshot = buildNetWorth({ ...input, priceHistory: { 'GC=F': [{ date: '2025-06-30', close: 3110.34768 }] } }, TODAY, TODAY)
    const rows = lines(buildItemsCsv(snapshot, null))

    expect(rows).toContain('Asset,Precious metals,Sample ring,Me,100,No,Yes,875,875,,2025-06-30,,,Gold,87.5,10,2020-03-01,600,,275,')
    expect(rows).toContain('Asset,Precious metals,Sample sold chain,Me,100,No,No,0,0,,,2025-01-10,,,,,,900,1250,350,')
  })
})

describe('buildValuationsCsv', () => {
  it('writes one row for each Valuation, oldest first, with the item name and kind', () => {
    const rows = lines(buildValuationsCsv(sample()))

    expect(rows[0]).toBe('Date,Type,Kind,Name,Value,Note')
    expect(rows[1]).toBe('2024-12-01,Asset,Vehicle,Sample sold car,9000,before sale')
    expect(rows).toContain('2025-06-01,Debt,Debt,Sample mortgage,300000,')
    expect(rows).toHaveLength(1 + 5)
  })

  it('skips a Valuation whose item is gone', () => {
    const input = sample()
    input.valuations.push({ id: 'v9', itemId: 'gone', date: '2025-06-01', value: 1 })

    expect(lines(buildValuationsCsv(input))).toHaveLength(1 + 5)
  })

  it('leaves out account numbers', () => {
    expect(buildValuationsCsv(sample())).not.toContain('123456789')
  })
})
