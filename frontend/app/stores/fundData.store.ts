import { defineStore } from 'pinia'
import { useVaultStore } from './vault.store'
import type { FundOverride } from '@/types/vault'
import { normalizeSymbol } from '@/utils/fundComposition'

export const useFundDataStore = defineStore('fundData', () => {
  const vault = useVaultStore()

  /** Save the user's data for one holding. An empty override removes it. */
  function setOverride(symbol: string, override: FundOverride): void {
    const key = normalizeSymbol(symbol)
    if (!key) throw new Error('Symbol is required.')
    const mix = override.mix
    if (mix && ![mix.stock, mix.bond, mix.cash].every((n) => Number.isFinite(n) && n >= 0)) throw new Error('Each part of a mix must be a number of 0 or more.')
    if (mix && !(mix.stock + mix.bond + mix.cash > 0)) throw new Error('A mix needs at least one part above 0.')
    if (override.proxy !== undefined) {
      const proxy = normalizeSymbol(override.proxy)
      if (proxy === key) throw new Error('A holding cannot use its own data as a stand-in.')
    }
    const clean: FundOverride = {}
    if (override.assetClass) clean.assetClass = override.assetClass
    // A whole class wins over a mix, so a mix beside it would never count.
    if (mix && !override.assetClass) clean.mix = { stock: mix.stock, bond: mix.bond, cash: mix.cash }
    if (override.region) clean.region = override.region
    if (override.size) clean.size = override.size
    if (override.proxy && override.proxy.trim() !== '') clean.proxy = normalizeSymbol(override.proxy)
    if (override.lookThrough !== undefined) clean.lookThrough = override.lookThrough

    vault.mutatePayload((p) => {
      if (Object.keys(clean).length === 0) Reflect.deleteProperty(p.fundOverrides, key)
      else p.fundOverrides[key] = clean
    })
  }

  function clearOverride(symbol: string): void {
    const key = normalizeSymbol(symbol)
    vault.mutatePayload((p) => {
      Reflect.deleteProperty(p.fundOverrides, key)
    })
  }

  return { setOverride, clearOverride }
})
