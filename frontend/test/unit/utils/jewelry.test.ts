import { describe, expect, it } from 'vitest'
import { AssetKind, Metal, ValuationMode, WeightUnit } from '~/types/enums'
import type { OtherAsset, PricePoint } from '~/types/vault'
import { buildJewelry, goldPricePerGram, isJewelry, karatOf, silverPricePerGram } from '~/utils/jewelry'
import { METAL_SYMBOLS } from '~/utils/metals'
import { buildNetWorth } from '~/utils/netWorth'
import type { NetWorthInput } from '~/utils/netWorth'

const TODAY = '2026-06-15'
// 3110.34768 per troy ounce is 100 per gram of pure gold.
const GOLD_PRICES: Record<string, PricePoint[]> = { [METAL_SYMBOLS[Metal.Gold]]: [{ date: '2026-06-10', close: 3110.34768 }] }

function metals(id: string, displayName: string, extra: Partial<OtherAsset> = {}): OtherAsset {
  return {
    id,
    kind: AssetKind.PreciousMetals,
    displayName,
    ownerId: 'o1',
    sharePct: 100,
    investable: false,
    valuationMode: ValuationMode.Typed,
    currency: 'USD',
    closedOn: null,
    notes: '',
    ...extra,
  }
}

function weighed(grams: number, purityPct: number): Partial<OtherAsset> {
  return { valuationMode: ValuationMode.Calculated, metal: { metal: Metal.Gold, weight: grams, unit: WeightUnit.Gram, purityPct } }
}

function section(assets: OtherAsset[], valuations: NetWorthInput['valuations'] = []) {
  const input: NetWorthInput = { owners: [{ id: 'o1', name: 'Me' }], assets, debts: [], valuations, priceHistory: GOLD_PRICES }
  return buildJewelry(buildNetWorth(input, TODAY, TODAY).assets)
}

describe('isJewelry', () => {
  it('is a precious-metals Asset with the investable flag off', () => {
    expect(isJewelry(metals('j', 'Sample ring'))).toBe(true)
    expect(isJewelry(metals('b', 'Sample bar', { investable: true }))).toBe(false)
    expect(isJewelry({ ...metals('h', 'Sample car'), kind: AssetKind.Vehicle })).toBe(false)
  })
})

describe('buildJewelry', () => {
  it('prices a weighed item from the gold price, with cost per gram and net', () => {
    // 10 g of 21K (87.5%) at 100 per pure gram is 875.
    const { rows } = section([metals('j', 'Sample bracelet', { ...weighed(10, 87.5), purchasedOn: '2020-03-01', purchaseCost: 600 })])

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      metal: Metal.Gold,
      purityPct: 87.5,
      grams: 10,
      purchasedOn: '2020-03-01',
      cost: 600,
      costPerGram: 60,
      isSold: false,
      soldOn: null,
      soldPrice: null,
      net: 275,
    })
    expect(rows[0]!.line.value).toBe(875)
  })

  it('gives a sold item its sold price and the net of the sale, and no value', () => {
    const { rows, heldCounted } = section([
      metals('s', 'Sample sold chain', { ...weighed(20, 91.6), closedOn: '2025-01-10', purchaseCost: 900, soldPrice: 1250 }),
    ])

    expect(rows[0]).toMatchObject({ isSold: true, soldOn: '2025-01-10', soldPrice: 1250, net: 350 })
    expect(rows[0]!.line.value).toBe(0)
    expect(heldCounted).toBe(0)
  })

  it('leaves the net empty when the cost or the sold price is not known', () => {
    const { rows } = section([
      metals('a', 'Sample earrings', weighed(4, 75)),
      metals('b', 'Sample old ring', { ...weighed(3, 75), closedOn: '2025-01-10', purchaseCost: 100 }),
    ])

    expect(rows.map((r) => r.net)).toEqual([null, null])
  })

  it('leaves the net empty for a held item that has no value yet', () => {
    const { rows } = section([metals('n', 'Sample new ring', { purchaseCost: 200 })])

    expect(rows[0]).toMatchObject({ cost: 200, net: null })
  })

  it('gives a karat only to gold: a silver piece has none', () => {
    const silver = { valuationMode: ValuationMode.Calculated, metal: { metal: Metal.Silver, weight: 50, unit: WeightUnit.Gram, purityPct: 100 } }
    const { rows } = section([metals('g', 'Sample gold ring', weighed(5, 87.5)), metals('s', 'Sample silver tray', silver)])

    expect(rows.map((r) => [r.line.asset.displayName, r.karat])).toEqual([
      ['Sample gold ring', 21],
      ['Sample silver tray', null],
    ])
  })

  it('keeps a typed item with no weight, valued by its Valuation', () => {
    const { rows } = section([metals('t', 'Sample watch', { purchaseCost: 300 })], [{ id: 'v', itemId: 't', date: '2026-01-01', value: 450 }])

    expect(rows[0]).toMatchObject({ metal: null, grams: null, costPerGram: null, net: 150 })
  })

  it('lists held items first, then sold ones, by name, and totals the held items', () => {
    const result = section([
      metals('z', 'Z sold', { closedOn: '2025-01-01' }),
      metals('b', 'B held', { ...weighed(1, 100), purchaseCost: 50, sharePct: 50 }),
      metals('a', 'A held', { ...weighed(2, 100), purchaseCost: 150 }),
      metals('bar', 'Sample bar', { ...weighed(100, 100), investable: true }),
    ])

    expect(result.rows.map((r) => r.line.asset.displayName)).toEqual(['A held', 'B held', 'Z sold'])
    // 200 for A, and half of 100 for B; the cost is counted the same way: 150 for A, half of 50 for B.
    expect(result.heldCounted).toBe(250)
    expect(result.heldCost).toBe(175)
    // A row's net is on the whole piece, as in the sheet: 100 − 50.
    expect(result.rows[1]).toMatchObject({ cost: 50, net: 50 })
  })

  it('converts troy ounces to grams', () => {
    const { rows } = section([
      metals('o', 'Sample coin', {
        valuationMode: ValuationMode.Calculated,
        metal: { metal: Metal.Gold, weight: 1, unit: WeightUnit.TroyOunce, purityPct: 91.67 },
      }),
    ])

    expect(rows[0]!.grams).toBe(31.1)
  })
})

describe('karatOf', () => {
  it.each([
    [100, 24],
    [87.5, 21],
    [91.6, 22],
    [75, 18],
    [58.5, 14],
    [95, null],
  ])('gives %s%% as %s karat', (purity, karat) => {
    expect(karatOf(purity)).toBe(karat)
  })
})

describe('goldPricePerGram', () => {
  it('gives 24K and 21K from the newest saved close', () => {
    expect(goldPricePerGram(GOLD_PRICES)).toEqual({ k24: 100, k21: 87.5, asOf: '2026-06-10' })
  })

  it('is null when no gold price is saved', () => {
    expect(goldPricePerGram({})).toBeNull()
  })
})

describe('silverPricePerGram', () => {
  it('gives pure silver per gram from the newest saved close', () => {
    // 31.1034768 per troy ounce is 1 per gram.
    const prices = {
      [METAL_SYMBOLS[Metal.Silver]]: [
        { date: '2026-06-09', close: 30 },
        { date: '2026-06-10', close: 31.1034768 },
      ],
    }

    expect(silverPricePerGram(prices)).toEqual({ perGram: 1, asOf: '2026-06-10' })
  })

  it('is null when no silver price is saved', () => {
    expect(silverPricePerGram(GOLD_PRICES)).toBeNull()
  })
})
