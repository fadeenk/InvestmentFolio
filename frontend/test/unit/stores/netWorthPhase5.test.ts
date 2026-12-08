import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useNetWorthStore } from '~/stores/netWorth.store'
import { useVaultStore } from '~/stores/vault.store'
import { AssetKind, Metal, ValuationMode, WeightUnit } from '~/types/enums'
import { VaultStatus } from '~/types/vault'
import type { MetalHolding } from '~/types/vault'
import { METAL_SYMBOLS } from '~/utils/metals'
import { addDays, todayISO } from '~/utils/netWorth'
import { cryptoPayload } from '../../helpers/crypto'

const GOLD: MetalHolding = { metal: Metal.Gold, weight: 2, unit: WeightUnit.TroyOunce, purityPct: 99.5 }

function setup() {
  setActivePinia(createPinia())
  const vault = useVaultStore()
  vault.payload = cryptoPayload({ assets: [] })
  vault.status = VaultStatus.UNLOCKED
  return { vault, store: useNetWorthStore() }
}

function assetOf(vault: ReturnType<typeof useVaultStore>, id: string) {
  return vault.payload!.assets.find((a) => a.id === id)!
}

describe('precious metals', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('adds a precious-metals Asset with a weight as calculated', () => {
    const { vault, store } = setup()
    const id = store.addAsset({ kind: AssetKind.PreciousMetals, displayName: 'Sample bar', metal: GOLD })

    expect(assetOf(vault, id)).toMatchObject({ valuationMode: ValuationMode.Calculated, metal: GOLD, investable: true })
  })

  it('adds a precious-metals Asset with no weight as typed', () => {
    const { vault, store } = setup()
    const id = store.addAsset({
      kind: AssetKind.PreciousMetals,
      displayName: 'Sample jewelry',
      investable: false,
      initialValue: 900,
      initialDate: '2025-01-01',
    })

    expect(assetOf(vault, id)).toMatchObject({ valuationMode: ValuationMode.Typed })
    expect(assetOf(vault, id)).not.toHaveProperty('metal')
  })

  it.each([
    ['a weight of 0', { weight: 0 }, 'Weight'],
    ['a weight that is not a number', { weight: Number.NaN }, 'Weight'],
    ['a purity of 0', { purityPct: 0 }, 'Purity'],
    ['a purity above 100', { purityPct: 100.5 }, 'Purity'],
  ])('rejects %s', (_label, change, message) => {
    const { vault, store } = setup()

    expect(() => store.addAsset({ kind: AssetKind.PreciousMetals, displayName: 'Sample bar', metal: { ...GOLD, ...change } })).toThrow(message)
    expect(vault.payload!.assets).toHaveLength(0)
  })

  it('rejects a weight on another kind', () => {
    const { store } = setup()

    expect(() => store.addAsset({ kind: AssetKind.Property, displayName: 'Sample house', metal: GOLD })).toThrow('Only precious metals')
  })

  it('sets a weight on an existing Asset and makes it calculated, then clears it and makes it typed again', () => {
    const { vault, store } = setup()
    const id = store.addAsset({ kind: AssetKind.PreciousMetals, displayName: 'Sample bar', initialValue: 3000, initialDate: '2025-01-01' })

    store.updateAsset(id, { metal: GOLD })
    expect(assetOf(vault, id)).toMatchObject({ valuationMode: ValuationMode.Calculated, metal: GOLD })

    store.updateAsset(id, { metal: null })
    expect(assetOf(vault, id).valuationMode).toBe(ValuationMode.Typed)
    expect(assetOf(vault, id)).not.toHaveProperty('metal')
    // The typed Valuation is still there.
    expect(vault.payload!.valuations).toHaveLength(1)
  })

  it('refuses a weight on an Asset that is not precious metals, and changes nothing', () => {
    const { vault, store } = setup()
    const id = store.addAsset({ kind: AssetKind.Vehicle, displayName: 'Sample car' })

    expect(() => store.updateAsset(id, { metal: GOLD })).toThrow('Only precious metals')
    expect(assetOf(vault, id)).not.toHaveProperty('metal')
  })

  it('does not apply the other fields of a refused update', () => {
    const { vault, store } = setup()
    const id = store.addAsset({ kind: AssetKind.Vehicle, displayName: 'Sample car' })
    vault.isDirty = false

    expect(() => store.updateAsset(id, { displayName: 'Renamed', sharePct: 50, metal: GOLD })).toThrow('Only precious metals')
    expect(() => store.updateAsset(id, { displayName: 'Renamed', discountPct: 10 })).toThrow('Only private investments')

    expect(assetOf(vault, id)).toMatchObject({ displayName: 'Sample car', sharePct: 100 })
    expect(vault.isDirty).toBe(false)
  })

  it('values a calculated Asset from the saved prices in the net worth snapshot', () => {
    const { vault, store } = setup()
    store.addAsset({ kind: AssetKind.PreciousMetals, displayName: 'Sample bar', metal: GOLD })
    vault.payload!.priceHistory[METAL_SYMBOLS[Metal.Gold]] = [{ date: todayISO(), close: 2100 }]

    expect(store.netWorth).toBe(4179)
    expect(store.investable).toBe(4179)
  })

  it('does not list a calculated Asset on the Update balances screen', () => {
    const { store } = setup()
    store.addAsset({ kind: AssetKind.PreciousMetals, displayName: 'Sample bar', metal: GOLD })
    store.addAsset({ kind: AssetKind.PreciousMetals, displayName: 'Sample jewelry', investable: false })

    expect(store.updateRows.map((r) => r.name)).toEqual(['Sample jewelry'])
  })
})

describe('purchase and sale of precious metals', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('saves the purchase date, the cost and the sold price, and clears each with null', () => {
    const { vault, store } = setup()
    const id = store.addAsset({ kind: AssetKind.PreciousMetals, displayName: 'Sample ring', investable: false, purchasedOn: '2020-03-01', purchaseCost: 600 })
    expect(assetOf(vault, id)).toMatchObject({ purchasedOn: '2020-03-01', purchaseCost: 600 })
    expect(assetOf(vault, id)).not.toHaveProperty('soldPrice')

    store.updateAsset(id, { soldPrice: 900 })
    expect(assetOf(vault, id)).toMatchObject({ purchasedOn: '2020-03-01', purchaseCost: 600, soldPrice: 900 })

    store.updateAsset(id, { purchasedOn: null, purchaseCost: null, soldPrice: null })
    for (const key of ['purchasedOn', 'purchaseCost', 'soldPrice']) expect(assetOf(vault, id)).not.toHaveProperty(key)
  })

  it.each([
    ['a purchase date that is not a date', { purchasedOn: '03/01/2020' }, 'Purchase date'],
    ['a purchase date in the future', { purchasedOn: addDays(todayISO(), 1) }, 'future'],
    ['a negative cost', { purchaseCost: -1 }, 'Cost'],
    ['a sold price that is not a number', { soldPrice: Number.NaN }, 'Sold price'],
  ])('refuses %s', (_label, details, message) => {
    const { vault, store } = setup()

    expect(() => store.addAsset({ kind: AssetKind.PreciousMetals, displayName: 'Sample ring', ...details })).toThrow(message)
    expect(vault.payload!.assets).toHaveLength(0)
  })

  it('refuses a purchase on another kind, and changes nothing', () => {
    const { vault, store } = setup()
    expect(() => store.addAsset({ kind: AssetKind.Vehicle, displayName: 'Sample car', purchaseCost: 100 })).toThrow('Only precious metals')

    const id = store.addAsset({ kind: AssetKind.Vehicle, displayName: 'Sample car' })
    expect(() => store.updateAsset(id, { displayName: 'Renamed', soldPrice: 100 })).toThrow('Only precious metals')
    expect(assetOf(vault, id)).toMatchObject({ displayName: 'Sample car' })
    expect(assetOf(vault, id)).not.toHaveProperty('soldPrice')
  })
})

describe('private-investment discount', () => {
  it('adds and updates the discount of a private investment', () => {
    const { vault, store } = setup()
    const id = store.addAsset({ kind: AssetKind.PrivateInvestment, displayName: 'Sample startup', discountPct: 20 })
    expect(assetOf(vault, id)).toMatchObject({ discountPct: 20 })

    store.updateAsset(id, { discountPct: 35 })
    expect(assetOf(vault, id)).toMatchObject({ discountPct: 35 })
  })

  it.each([-1, 101, Number.NaN])('rejects a discount of %s', (discount) => {
    const { store } = setup()
    const id = store.addAsset({ kind: AssetKind.PrivateInvestment, displayName: 'Sample startup' })

    expect(() => store.updateAsset(id, { discountPct: discount })).toThrow('Discount')
  })

  it('refuses a discount on another kind', () => {
    const { store } = setup()
    const id = store.addAsset({ kind: AssetKind.Property, displayName: 'Sample house' })

    expect(() => store.updateAsset(id, { discountPct: 10 })).toThrow('Only private investments')
    expect(() => store.addAsset({ kind: AssetKind.Vehicle, displayName: 'Sample car', discountPct: 10 })).toThrow('Only private investments')
  })
})

describe('after-tax rates and reminder ages', () => {
  it('starts with the defaults in a new file', () => {
    const { store } = setup()

    expect(store.afterTaxSettings).toEqual({ longTermRatePct: 15, shortTermRatePct: 24, incomeRatePct: 22, propertySaleCostPct: 8 })
    expect(store.reminderDays).toEqual({ property: 90, vehicle: 180, 'private-investment': 180, 'lent-out': 90 })
  })

  it('changes only the rates that are given', () => {
    const { vault, store } = setup()
    store.setAfterTaxSettings({ longTermRatePct: 20, propertySaleCostPct: 6 })

    expect(vault.payload!.afterTaxSettings).toEqual({ longTermRatePct: 20, shortTermRatePct: 24, incomeRatePct: 22, propertySaleCostPct: 6 })
    expect(vault.isDirty).toBe(true)
  })

  it.each([-1, 100.01, Number.NaN])('rejects a rate of %s and changes nothing', (rate) => {
    const { vault, store } = setup()

    expect(() => store.setAfterTaxSettings({ longTermRatePct: 20, shortTermRatePct: rate })).toThrow('between 0 and 100')
    expect(vault.payload!.afterTaxSettings.longTermRatePct).toBe(15)
  })

  it('changes the reminder age of a kind, and 0 turns it off', () => {
    const { vault, store } = setup()
    store.setReminderDays({ property: 30, vehicle: 0 })

    expect(vault.payload!.reminderDays).toEqual({ property: 30, vehicle: 0, 'private-investment': 180, 'lent-out': 90 })
  })

  it.each([-1, 1.5, 4000])('rejects %s days', (days) => {
    const { vault, store } = setup()

    expect(() => store.setReminderDays({ property: days })).toThrow('whole number')
    expect(vault.payload!.reminderDays.property).toBe(90)
  })

  it('saves rates and reminder ages together, or neither', () => {
    const { vault, store } = setup()

    store.saveTaxSettings({ longTermRatePct: 18 }, { property: 60 })
    expect(vault.payload!.afterTaxSettings.longTermRatePct).toBe(18)
    expect(vault.payload!.reminderDays.property).toBe(60)

    expect(() => store.saveTaxSettings({ longTermRatePct: 30 }, { property: 1.5 })).toThrow('Property reminder')
    expect(() => store.saveTaxSettings({ longTermRatePct: 130 }, { property: 70 })).toThrow('The long-term rate must be between 0 and 100')
    expect(vault.payload!.afterTaxSettings.longTermRatePct).toBe(18)
    expect(vault.payload!.reminderDays.property).toBe(60)
  })

  it('rejects a kind that has no reminder', () => {
    const { store } = setup()

    expect(() => store.setReminderDays({ cash: 30 } as never)).toThrow('no reminder')
  })
})

describe('after-tax view and reminders in the store', () => {
  it('computes the after-tax figures from the rates of the file', () => {
    const { store } = setup()
    store.addAsset({ kind: AssetKind.Property, displayName: 'Sample house', initialValue: 400000, initialDate: '2020-01-01' })
    store.addDebt({ displayName: 'Sample mortgage', initialValue: 300000, initialDate: '2020-01-01' })

    expect(store.afterTax!.afterTaxAssetTotal).toBe(368000)
    expect(store.afterTax!.afterTaxNetWorth).toBe(68000)

    store.setAfterTaxSettings({ propertySaleCostPct: 0 })
    expect(store.afterTax!.afterTaxNetWorth).toBe(100000)
  })

  it('lists a value that is older than the reminder age and stops when it is updated', () => {
    const { store } = setup()
    const oldDate = addDays(todayISO(), -100)
    const id = store.addAsset({ kind: AssetKind.Property, displayName: 'Sample house', initialValue: 400000, initialDate: oldDate })

    expect(store.reminders).toEqual([expect.objectContaining({ assetId: id, ageDays: 100, limitDays: 90 })])

    store.saveBalances(todayISO(), [{ itemId: id, value: 410000 }])
    expect(store.reminders).toEqual([])
  })

  it('follows the reminder age of the file', () => {
    const { store } = setup()
    store.addAsset({ kind: AssetKind.Property, displayName: 'Sample house', initialValue: 400000, initialDate: addDays(todayISO(), -100) })

    store.setReminderDays({ property: 365 })
    expect(store.reminders).toEqual([])
  })

  it('has no figures when the vault is locked', () => {
    setActivePinia(createPinia())
    const store = useNetWorthStore()

    expect(store.afterTax).toBeNull()
    expect(store.reminders).toEqual([])
  })
})
