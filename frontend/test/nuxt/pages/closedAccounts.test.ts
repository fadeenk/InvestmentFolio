import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import IncomePage from '~/pages/income.vue'
import SettingsPage from '~/pages/settings.vue'
import TransactionsPage from '~/pages/transactions.vue'
import { usePreferencesStore } from '~/stores/preferences'
import { useVaultStore } from '~/stores/vault.store'
import { VaultStatus } from '~/types/vault'
import { accountsOf } from '~/utils/accounts'
import { cryptoAccount, cryptoPayload } from '../../helpers/crypto'

const stubs = {
  NuxtLink: { template: '<a><slot /></a>' },
  UButton: {
    props: ['label', 'disabled', 'ariaLabel'],
    emits: ['click'],
    template: '<button :disabled="disabled" :aria-label="ariaLabel" @click="$emit(\'click\')">{{ label }}</button>',
  },
  UModal: { template: '<div><slot name="body" /><slot name="footer" /></div>' },
  USelect: {
    props: ['modelValue', 'items', 'ariaLabel'],
    template: '<select :aria-label="ariaLabel"><option v-for="item in items" :key="item.value" :value="item.value">{{ item.label }}</option></select>',
  },
  UInput: { props: ['modelValue', 'type'], template: '<input :type="type ?? \'text\'" :value="modelValue" />' },
  USwitch: {
    props: ['modelValue', 'label'],
    emits: ['update:modelValue'],
    template:
      '<label :data-testid="label.startsWith(\'Show closed\') ? \'show-closed\' : undefined"><input type="checkbox" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)" />{{ label }}</label>',
  },
  AccountFilter: {
    props: ['items', 'closedCount'],
    template: '<div data-testid="account-filter"><span v-for="item in items" :key="item.value">{{ item.label }};</span><em>closed {{ closedCount }}</em></div>',
  },
}

function unlock(): void {
  const vault = useVaultStore()
  vault.payload = cryptoPayload({
    assets: [cryptoAccount('a', 'Sample open A'), { ...cryptoAccount('b', 'Sample closed B'), closedOn: '2024-01-01' }, cryptoAccount('c', 'Sample open C')],
  })
  vault.status = VaultStatus.UNLOCKED
}

let wrapper: ReturnType<typeof mount> | undefined

beforeEach(() => {
  setActivePinia(createPinia())
  unlock()
  vi.stubGlobal('confirm', vi.fn().mockReturnValue(false))
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.unstubAllGlobals()
})

describe.each([
  ['Transactions', TransactionsPage],
  ['Income', IncomePage],
])('%s page: closed accounts', (_name, page) => {
  it('hides a closed account from the account filter until the user shows closed accounts', async () => {
    wrapper = mount(page, { global: { stubs } })

    const filter = () => wrapper!.find('[data-testid="account-filter"]').text()
    expect(filter()).toContain('Sample open A')
    expect(filter()).not.toContain('Sample closed B')
    expect(filter()).toContain('closed 1')

    usePreferencesStore().setShowClosedAccounts(true)
    await wrapper.vm.$nextTick()

    expect(filter()).toContain('Sample closed B')
  })
})

describe('Settings page: closed accounts', () => {
  const managedNames = () => wrapper!.findAll('[data-testid="managed-account"]').map((row) => row.find('p').text())

  it('hides a closed account from the account list and the import list until the user shows them', async () => {
    wrapper = mount(SettingsPage, { global: { stubs } })

    expect(managedNames()).toEqual(['Sample open A', 'Sample open C'])
    expect(wrapper.find('select[aria-label="Select account for import"]').text()).not.toContain('Sample closed B')

    await wrapper.find('[data-testid="show-closed"] input').setValue(true)

    expect(managedNames()).toEqual(['Sample open A', 'Sample closed B', 'Sample open C'])
    expect(wrapper.find('select[aria-label="Select account for import"]').text()).toContain('Sample closed B')
  })

  it('moves an account past a hidden one and keeps every account', async () => {
    wrapper = mount(SettingsPage, { global: { stubs } })

    await wrapper.findAll('[data-testid="managed-account"]')[1]!.find('button[aria-label="Move account up"]').trigger('click')

    expect(accountsOf(useVaultStore().payload!).map((a) => a.id)).toEqual(['c', 'b', 'a'])
  })
})
