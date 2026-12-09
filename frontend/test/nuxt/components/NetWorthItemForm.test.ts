import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import NetWorthItemForm from '~/components/net-worth/NetWorthItemForm.vue'
import { useNetWorthStore } from '~/stores/netWorth.store'
import { useVaultStore } from '~/stores/vault.store'
import { AssetKind, Metal, WeightUnit } from '~/types/enums'
import { VaultStatus } from '~/types/vault'
import { cryptoPayload } from '../../helpers/crypto'

const stubs = {
  USlideover: { template: '<div><slot name="body" /><slot name="footer" /></div>' },
  UCheckbox: { props: ['modelValue', 'label'], template: '<label>{{ label }}</label>' },
  UFormField: { props: ['label', 'help'], template: '<div class="field" :data-label="label"><small>{{ help }}</small><slot /></div>' },
  UButton: { props: ['label'], template: '<button>{{ label }}</button>' },
  UInput: { props: ['modelValue'], template: '<input :value="modelValue" />' },
  USelect: { props: ['modelValue', 'items'], template: '<select />' },
  USwitch: { props: ['modelValue', 'label'], template: '<label>{{ label }}</label>' },
  UTextarea: { props: ['modelValue'], template: '<textarea />' },
}

describe('asset form: purity of precious metals', () => {
  let wrapper: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    setActivePinia(createPinia())
    const vault = useVaultStore()
    vault.payload = cryptoPayload()
    vault.status = VaultStatus.UNLOCKED
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
  })

  function purityHelpFor(metal: Metal): string {
    const id = useNetWorthStore().addAsset({
      kind: AssetKind.PreciousMetals,
      displayName: `Sample ${metal} piece`,
      investable: false,
      metal: { metal, weight: 10, unit: WeightUnit.Gram, purityPct: 92.5 },
    })
    wrapper = mount(NetWorthItemForm, { props: { open: true, mode: 'asset', itemId: id }, global: { stubs } })
    return wrapper.find('[data-label="Purity %"] small').text()
  }

  it('explains gold purity in karat', () => {
    expect(purityHelpFor(Metal.Gold)).toContain('karat')
  })

  it('gives silver no karat: sterling is 92.5', () => {
    const help = purityHelpFor(Metal.Silver)

    expect(help).not.toContain('karat')
    expect(help).toContain('92.5')
  })
})
