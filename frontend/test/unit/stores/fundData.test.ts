import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it } from 'vitest'
import { useFundDataStore } from '~/stores/fundData.store'
import { useVaultStore } from '~/stores/vault.store'
import { AllocationClass, CompanySize, Region } from '~/types/enums'
import { VaultStatus } from '~/types/vault'
import type { Position } from '~/types/vault'
import { account, position } from '../../helpers/allocation'
import { cryptoPayload } from '../../helpers/crypto'

function setup(positions: Position[] = [position('brk', 'SPXX', 1000)]) {
  setActivePinia(createPinia())
  const vault = useVaultStore()
  vault.payload = cryptoPayload({ assets: [account({ id: 'brk', displayName: 'Sample brokerage', currentBalance: 1000 })], positions })
  vault.status = VaultStatus.UNLOCKED
  return { vault, funds: useFundDataStore() }
}

describe('fund data store: overrides', () => {
  it('saves the override of a holding under its upper-case symbol', () => {
    const { vault, funds } = setup()

    funds.setOverride(' sample hsa fund ', {
      assetClass: AllocationClass.Bonds,
      region: Region.Us,
      size: CompanySize.Large,
      proxy: ' vtest ',
      lookThrough: false,
    })

    expect(vault.payload!.fundOverrides).toEqual({
      'SAMPLE HSA FUND': { assetClass: AllocationClass.Bonds, region: Region.Us, size: CompanySize.Large, proxy: 'VTEST', lookThrough: false },
    })
    expect(vault.isDirty).toBe(true)
  })

  it('removes the override when nothing is left in it, and on clear', () => {
    const { vault, funds } = setup()
    funds.setOverride('ONEX', { region: Region.Emerging })
    funds.setOverride('TWOX', { size: CompanySize.Mid })

    funds.setOverride('ONEX', {})
    funds.clearOverride('twox')

    expect(vault.payload!.fundOverrides).toEqual({})
  })

  it('keeps only the class when an override has both a class and a mix', () => {
    const { vault, funds } = setup()

    funds.setOverride('ONEX', { assetClass: AllocationClass.Cash, mix: { stock: 0.5, bond: 0.5, cash: 0 } })

    expect(vault.payload!.fundOverrides).toEqual({ ONEX: { assetClass: AllocationClass.Cash } })
  })

  it('refuses a mix with nothing in it, a holding that uses itself, and an empty symbol', () => {
    const { funds } = setup()

    expect(() => funds.setOverride('ONEX', { mix: { stock: -1, bond: 2, cash: 0 } })).toThrow('0 or more')
    expect(() => funds.setOverride('ONEX', { mix: { stock: 0, bond: 0, cash: 0 } })).toThrow('mix')
    expect(() => funds.setOverride('ONEX', { proxy: 'onex' })).toThrow('own data')
    expect(() => funds.setOverride('  ', { region: Region.Us })).toThrow('Symbol')
  })
})
