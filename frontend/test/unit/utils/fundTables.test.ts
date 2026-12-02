import { describe, expect, it } from 'vitest'
import { AllocationClass, CompanySize, Region } from '~/types/enums'
import { categoryRule, isAllocationCategory, regionForCountry, sizeForMarketCap } from '~/utils/fundTables'

describe('categoryRule', () => {
  it('maps the US categories to US and a size', () => {
    expect(categoryRule('Large Blend')).toMatchObject({ region: { [Region.Us]: 1 }, size: { [CompanySize.Large]: 1 } })
    expect(categoryRule('Mid-Cap Growth')).toMatchObject({ size: { [CompanySize.Mid]: 1 } })
    expect(categoryRule('Small Value')).toMatchObject({ size: { [CompanySize.Small]: 1 } })
  })

  it('maps foreign and emerging categories', () => {
    expect(categoryRule('Foreign Large Blend')?.region).toEqual({ [Region.Developed]: 1 })
    expect(categoryRule('Foreign Small/Mid Value')?.size).toEqual({ [CompanySize.Mid]: 0.5, [CompanySize.Small]: 0.5 })
    expect(categoryRule('Diversified Emerging Mkts')?.region).toEqual({ [Region.Emerging]: 1 })
    expect(categoryRule('Europe Stock')?.region).toEqual({ [Region.Developed]: 1 })
  })

  it('splits global funds across regions', () => {
    const region = categoryRule('Global Large-Stock Blend')?.region
    expect(region?.[Region.Us]).toBeCloseTo(0.6)
    expect(Object.values(region ?? {}).reduce((a, b) => a + (b ?? 0), 0)).toBeCloseTo(1)
  })

  it('puts real estate and commodity categories in a whole class', () => {
    expect(categoryRule('Real Estate')?.wholeClass).toBe(AllocationClass.RealEstate)
    expect(categoryRule('Global Real Estate')?.wholeClass).toBe(AllocationClass.RealEstate)
    expect(categoryRule('Commodities Focused')?.wholeClass).toBe(AllocationClass.Commodities)
    expect(categoryRule('Commodities Broad Basket')?.wholeClass).toBe(AllocationClass.Commodities)
  })

  it('gives target-date and allocation funds a blend that adds up to 1', () => {
    for (const name of ['Target-Date 2050', 'Moderate Allocation', 'Allocation--70% to 85% Equity']) {
      const rule = categoryRule(name)
      expect(Object.values(rule?.region ?? {}).reduce((a, b) => a + (b ?? 0), 0)).toBeCloseTo(1)
      expect(Object.values(rule?.size ?? {}).reduce((a, b) => a + (b ?? 0), 0)).toBeCloseTo(1)
    }
  })

  it('treats a bond category as US with no whole class', () => {
    expect(categoryRule('Intermediate Core Bond')?.region).toEqual({ [Region.Us]: 1 })
    expect(categoryRule('Intermediate Core Bond')?.wholeClass).toBeUndefined()
  })

  it('returns null for a category it does not know and for no category', () => {
    expect(categoryRule('Strange New Category')).toBeNull()
    expect(categoryRule(null)).toBeNull()
    expect(categoryRule('  ')).toBeNull()
  })

  it('ignores case', () => {
    expect(categoryRule('large blend')?.region).toEqual({ [Region.Us]: 1 })
  })
})

describe('isAllocationCategory', () => {
  it('is true for target-date and allocation names', () => {
    expect(isAllocationCategory('Target-Date 2045')).toBe(true)
    expect(isAllocationCategory('Allocation--50% to 70% Equity')).toBe(true)
    expect(isAllocationCategory('Large Blend')).toBe(false)
    expect(isAllocationCategory(null)).toBe(false)
  })
})

describe('regionForCountry', () => {
  it('finds US, emerging and developed countries', () => {
    expect(regionForCountry('United States')).toBe(Region.Us)
    expect(regionForCountry('India')).toBe(Region.Emerging)
    expect(regionForCountry('taiwan')).toBe(Region.Emerging)
    expect(regionForCountry('Germany')).toBe(Region.Developed)
    expect(regionForCountry('Japan')).toBe(Region.Developed)
  })

  it('returns null when there is no country', () => {
    expect(regionForCountry(null)).toBeNull()
    expect(regionForCountry('')).toBeNull()
  })
})

describe('sizeForMarketCap', () => {
  it('uses 10 billion and 2 billion as the limits', () => {
    expect(sizeForMarketCap(10_000_000_000)).toBe(CompanySize.Large)
    expect(sizeForMarketCap(9_999_999_999)).toBe(CompanySize.Mid)
    expect(sizeForMarketCap(2_000_000_000)).toBe(CompanySize.Mid)
    expect(sizeForMarketCap(1_999_999_999)).toBe(CompanySize.Small)
  })

  it('returns null for no usable value', () => {
    expect(sizeForMarketCap(null)).toBeNull()
    expect(sizeForMarketCap(0)).toBeNull()
    expect(sizeForMarketCap(Number.NaN)).toBeNull()
  })
})
