import { describe, expect, it } from 'vitest'
import { AssetKind, Metal, ValuationMode, WeightUnit } from '~/types/enums'
import type { Asset, MetalHolding, PricePoint } from '~/types/vault'
import { GRAMS_PER_TROY_OUNCE, METAL_SYMBOLS, firstMetalCloseDate, heldMetals, metalCloseOn, metalOf, metalValueOn, pureTroyOunces } from '~/utils/metals'
import { buildNetWorth, buildNetWorthSeries, earliestDataDate } from '~/utils/netWorth'
import type { NetWorthInput } from '~/utils/netWorth'

const TODAY = '2025-07-01'

function metalAsset(id: string, holding: MetalHolding | undefined, extra: Partial<Asset> = {}): Asset {
  return {
    id,
    kind: AssetKind.PreciousMetals,
    displayName: `Sample ${id}`,
    ownerId: 'o1',
    sharePct: 100,
    investable: true,
    valuationMode: holding ? ValuationMode.Calculated : ValuationMode.Typed,
    currency: 'USD',
    closedOn: null,
    notes: '',
    ...(holding ? { metal: holding } : {}),
    ...extra,
  } as Asset
}

function closes(...points: Array<[string, number]>): PricePoint[] {
  return points.map(([date, close]) => ({ date, close }))
}

const GOLD_BAR: MetalHolding = { metal: Metal.Gold, weight: 2, unit: WeightUnit.TroyOunce, purityPct: 99.5 }

describe('pureTroyOunces', () => {
  it('multiplies troy ounces by purity', () => {
    expect(pureTroyOunces(GOLD_BAR)).toBeCloseTo(1.99, 6)
  })

  it('converts grams to troy ounces', () => {
    const grams: MetalHolding = { metal: Metal.Silver, weight: GRAMS_PER_TROY_OUNCE * 10, unit: WeightUnit.Gram, purityPct: 50 }
    expect(pureTroyOunces(grams)).toBeCloseTo(5, 6)
  })
})

describe('metalCloseOn and metalValueOn', () => {
  const history = { [METAL_SYMBOLS[Metal.Gold]]: closes(['2025-06-27', 2000], ['2025-06-30', 2100], ['2025-06-20', 1900]) }

  it('uses the newest close on or before the date, whatever the order of the saved points', () => {
    expect(metalCloseOn(history, Metal.Gold, '2025-06-29')).toEqual({ price: 2000, date: '2025-06-27' })
    expect(metalCloseOn(history, Metal.Gold, '2025-07-01')).toEqual({ price: 2100, date: '2025-06-30' })
  })

  it('returns null before the first close, for an unpriced metal and for no history', () => {
    expect(metalCloseOn(history, Metal.Gold, '2025-06-01')).toBeNull()
    expect(metalCloseOn(history, Metal.Silver, '2025-07-01')).toBeNull()
    expect(metalCloseOn(undefined, Metal.Gold, '2025-07-01')).toBeNull()
  })

  it('ignores a close that is not a positive number', () => {
    const bad = {
      [METAL_SYMBOLS[Metal.Gold]]: [
        { date: '2025-06-30', close: 0 },
        { date: '2025-06-29', close: 'x' },
        { date: '2025-06-28', close: 1800 },
      ],
    }
    expect(metalCloseOn(bad, Metal.Gold, '2025-07-01')).toEqual({ price: 1800, date: '2025-06-28' })
  })

  it('values a holding at pure ounces × close, rounded to cents', () => {
    expect(metalValueOn(GOLD_BAR, '2025-07-01', history)).toEqual({ value: 4179, asOf: '2025-06-30' })
  })

  it('has no value before the first close', () => {
    expect(metalValueOn(GOLD_BAR, '2025-06-01', history)).toBeNull()
  })

  it('finds the first saved close', () => {
    expect(firstMetalCloseDate(history, Metal.Gold)).toBe('2025-06-20')
    expect(firstMetalCloseDate(history, Metal.Silver)).toBeNull()
  })
})

describe('metalOf and heldMetals', () => {
  it('reads the holding of a precious-metals Asset and nothing from other Assets', () => {
    expect(metalOf(metalAsset('bar', GOLD_BAR))).toEqual(GOLD_BAR)
    expect(metalOf(metalAsset('jewelry', undefined))).toBeUndefined()
  })

  it('lists each held metal once and skips closed Assets', () => {
    const assets = [
      metalAsset('a', GOLD_BAR),
      metalAsset('b', { ...GOLD_BAR, weight: 1 }),
      metalAsset('c', { ...GOLD_BAR, metal: Metal.Silver }, { closedOn: '2025-01-01' }),
      metalAsset('d', undefined),
    ]
    expect(heldMetals(assets)).toEqual([Metal.Gold])
  })
})

describe('net worth with a priced metals Asset', () => {
  function input(extra: Partial<NetWorthInput> = {}): NetWorthInput {
    return {
      owners: [{ id: 'o1', name: 'Me' }],
      assets: [metalAsset('bar', GOLD_BAR)],
      debts: [],
      valuations: [{ id: 'v1', itemId: 'bar', date: '2025-01-10', value: 3000 }],
      priceHistory: { [METAL_SYMBOLS[Metal.Gold]]: closes(['2025-06-20', 1900], ['2025-06-30', 2100]) },
      ...extra,
    }
  }

  it('counts the calculated value today, with the date of the close', () => {
    const snapshot = buildNetWorth(input(), TODAY, TODAY)

    expect(snapshot.assets[0]).toMatchObject({ value: 4179, asOf: '2025-06-30' })
    expect(snapshot.netWorth).toBe(4179)
    expect(snapshot.investable).toBe(4179)
  })

  it('uses a close dated after today for today (Yahoo dates a futures session in UTC), and shows today as its date', () => {
    const tomorrow = input({ priceHistory: { [METAL_SYMBOLS[Metal.Gold]]: closes(['2025-06-30', 2100], ['2025-07-02', 2200]) } })

    expect(buildNetWorth(tomorrow, TODAY, TODAY).assets[0]).toMatchObject({ value: 4378, asOf: TODAY })
    // A past date still uses only the closes up to that date.
    expect(buildNetWorth(tomorrow, '2025-07-01', '2025-07-05').assets[0]).toMatchObject({ value: 4179, asOf: '2025-06-30' })
  })

  it('uses the close of that date for a past date', () => {
    const snapshot = buildNetWorth(input(), '2025-06-25', TODAY)

    expect(snapshot.assets[0]!.value).toBeCloseTo(1.99 * 1900, 2)
  })

  it('falls back to typed Valuations before the first close', () => {
    const snapshot = buildNetWorth(input(), '2025-02-01', TODAY)

    expect(snapshot.assets[0]).toMatchObject({ value: 3000, asOf: '2025-01-10' })
  })

  it('is not priced before its purchase date, and falls back to typed Valuations there', () => {
    const bought = input({ assets: [metalAsset('bar', GOLD_BAR, { purchasedOn: '2025-06-25' })], valuations: [] })

    expect(buildNetWorth(bought, '2025-06-24', TODAY).assets[0]).toMatchObject({ value: 0, asOf: null })
    expect(buildNetWorth(bought, '2025-06-25', TODAY).assets[0]!.value).toBeCloseTo(1.99 * 1900, 2)
    expect(buildNetWorth(bought, TODAY, TODAY).assets[0]!.value).toBe(4179)
  })

  it('stays typed when the Asset has no weight, even with prices saved', () => {
    const typed = input({ assets: [metalAsset('bar', undefined)] })
    expect(buildNetWorth(typed, TODAY, TODAY).assets[0]).toMatchObject({ value: 3000, asOf: '2025-01-10' })
  })

  it('stays typed when the file has no prices yet', () => {
    expect(buildNetWorth(input({ priceHistory: {} }), TODAY, TODAY).assets[0]!.value).toBe(3000)
  })

  it('applies the Share to the calculated value', () => {
    const half = input({ assets: [metalAsset('bar', GOLD_BAR, { sharePct: 50 })] })
    expect(buildNetWorth(half, TODAY, TODAY).netWorth).toBeCloseTo(2089.5, 2)
  })

  it('values a closed Asset at 0', () => {
    const closed = input({ assets: [metalAsset('bar', GOLD_BAR, { closedOn: '2025-06-01' })] })
    expect(buildNetWorth(closed, TODAY, TODAY).netWorth).toBe(0)
  })

  it('starts the history at the first saved close when that is the earliest data', () => {
    const noValuations = input({ valuations: [] })

    expect(earliestDataDate(noValuations)).toBe('2025-06-20')
    const series = buildNetWorthSeries(noValuations, TODAY)
    expect(series[0]).toMatchObject({ date: '2025-06-20' })
    expect(series[series.length - 1]).toMatchObject({ date: TODAY, netWorth: 4179 })
  })
})
