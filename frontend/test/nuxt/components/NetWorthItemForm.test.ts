import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import NetWorthItemForm from '~/components/net-worth/NetWorthItemForm.vue'
import { useNetWorthStore } from '~/stores/netWorth.store'
import { useVaultStore } from '~/stores/vault.store'
import { AssetKind, Metal, ValuationMode, WeightUnit } from '~/types/enums'
import { VaultStatus } from '~/types/vault'
import type { VaultPayload } from '~/types/vault'
import { createEmptyPayload } from '~/utils/migrate'
import * as handleStore from '~/utils/vaultHandleStore'
import { cryptoAccount, cryptoPayload } from '../../helpers/crypto'
import { diskFile, useFastKeys, vaultBytes } from '../../helpers/vaultFile'

const stubs = {
  USlideover: { template: '<div><slot name="body" /><slot name="footer" /></div>' },
  UCheckbox: { props: ['modelValue', 'label'], template: '<label>{{ label }}</label>' },
  UFormField: { props: ['label', 'help'], template: '<div class="field" :data-label="label"><small>{{ help }}</small><slot /></div>' },
  UButton: { props: ['label'], template: '<button>{{ label }}</button>' },
  UInput: {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
  },
  USelect: { props: ['modelValue', 'items'], template: '<select />' },
  USwitch: { props: ['modelValue', 'label'], template: '<label>{{ label }}</label>' },
  UTextarea: {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: '<textarea :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
  },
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

describe('asset and debt form: notes', () => {
  const PASS = 'sample-passphrase'
  const NOTE = 'First line\n\n  Third line, indented\n<b>x</b>'
  const ACCOUNT_KINDS = [AssetKind.Investment, AssetKind.Cash, AssetKind.Crypto]
  const items = [
    ...ACCOUNT_KINDS.map((kind) => ({ label: `an account of the kind ${kind}`, mode: 'asset' as const, id: kind })),
    { label: 'a property', mode: 'asset' as const, id: 'house' },
    { label: 'a debt', mode: 'debt' as const, id: 'loan' },
  ]
  let wrapper: ReturnType<typeof mountForm> | undefined

  function mountForm(mode: 'asset' | 'debt', itemId: string | null) {
    return mount(NetWorthItemForm, { props: { open: true, mode, itemId }, global: { stubs } })
  }

  function samplePayload(): VaultPayload {
    const payload = createEmptyPayload()
    payload.owners = [{ id: 'o1', name: 'Me' }]
    const item = { ownerId: 'o1', sharePct: 100, closedOn: null, notes: '' }
    payload.assets = [
      ...ACCOUNT_KINDS.map((kind) => ({ ...cryptoAccount(kind), kind })),
      {
        ...item,
        id: 'house',
        kind: AssetKind.Property,
        displayName: 'Sample house',
        investable: false,
        valuationMode: ValuationMode.Typed,
        currency: 'USD',
      },
    ]
    payload.debts = [{ ...item, id: 'loan', displayName: 'Sample loan', linkedAssetId: null, interestRatePct: null }]
    return payload
  }

  function noteOf(id: string): string | undefined {
    const { assets, debts } = useVaultStore().payload!
    return [...assets, ...debts].find((item) => item.id === id)?.notes
  }

  function noteField(): HTMLTextAreaElement {
    return wrapper!.get<HTMLTextAreaElement>('textarea[aria-label="Notes"]').element
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
    vi.spyOn(handleStore, 'saveHandle').mockResolvedValue(undefined)
    useFastKeys()
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
  })

  it.each(items)('keeps the line breaks for $label through a save and a reload of the file', async ({ mode, id }) => {
    const disk = diskFile(await vaultBytes(samplePayload(), PASS))
    await useVaultStore().openVault(disk.handle, PASS)
    wrapper = mountForm(mode, id)
    expect(Number(noteField().getAttribute('rows'))).toBeGreaterThan(1)
    await wrapper.get('textarea[aria-label="Notes"]').setValue(NOTE)
    await wrapper.get('form').trigger('submit')
    await useVaultStore().saveVault()
    wrapper.unmount()

    setActivePinia(createPinia())
    await useVaultStore().openVault(disk.handle, PASS)

    expect(noteOf(id)).toBe(NOTE)
    wrapper = mountForm(mode, id)
    expect(noteField().value).toBe(NOTE)
  })

  it.each(['asset', 'debt'] as const)('saves the note of a new %s', async (mode) => {
    const vault = useVaultStore()
    vault.payload = { ...samplePayload(), assets: [], debts: [] }
    vault.status = VaultStatus.UNLOCKED
    wrapper = mountForm(mode, null)

    await wrapper.get('.field[data-label="Name"] input').setValue('Sample item')
    await wrapper.get('textarea[aria-label="Notes"]').setValue(NOTE)
    await wrapper.get('form').trigger('submit')

    expect([...vault.payload.assets, ...vault.payload.debts]).toMatchObject([{ displayName: 'Sample item', notes: NOTE }])
  })
})
