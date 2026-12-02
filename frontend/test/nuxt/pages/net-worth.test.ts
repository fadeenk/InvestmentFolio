import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import NetWorthPage from '~/pages/net-worth/index.vue'
import UpdateBalancesPage from '~/pages/net-worth/update.vue'
import { useNetWorthStore } from '~/stores/netWorth.store'
import { useVaultStore } from '~/stores/vault.store'
import { AssetKind, CostBasisMethod, DateFormat, Theme, TimeRange } from '~/types/enums'
import { VaultStatus, type VaultPayload } from '~/types/vault'

function createPayload(): VaultPayload {
  return {
    schemaVersion: 4,
    createdAt: '2025-01-01T00:00:00.000Z',
    lastSyncedAt: null,
    owners: [{ id: 'o1', name: 'Me' }],
    assets: [],
    debts: [],
    valuations: [],
    transactions: [],
    positions: [],
    taxLots: [],
    closedLots: [],
    dividends: [],
    priceHistory: {},
    lastSyncSummary: null,
    googleSheetsClientId: '',
    exchangeConnections: [],
    worthlessCoins: [],
    fundData: {},
    fundOverrides: {},
    metadata: {
      displayPreferences: {
        theme: Theme.SYSTEM,
        currencyFormat: 'USD',
        dateFormat: DateFormat.YYYY_MM_DD,
        defaultAccountFilter: null,
        defaultCostBasisMethod: CostBasisMethod.FIFO,
        defaultTimeRange: TimeRange.YTD,
      },
      costBasisMethodByAccount: {},
      lastSavedAt: null,
    },
  }
}

const stubs = {
  NuxtLink: { template: '<a><slot /></a>' },
  UButton: {
    props: ['label'],
    template: '<button>{{ label }}</button>',
  },
  UInput: {
    props: ['modelValue', 'type', 'placeholder'],
    emits: ['update:modelValue'],
    template: '<input :type="type ?? \'text\'" :placeholder="placeholder" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
  },
  NetWorthChart: { template: '<div data-testid="chart" />' },
  NetWorthItemForm: { template: '<div data-testid="item-form" />' },
}

function seed(): void {
  const vault = useVaultStore()
  vault.payload = createPayload()
  vault.status = VaultStatus.UNLOCKED
  const store = useNetWorthStore()
  const house = store.addAsset({ kind: AssetKind.Property, displayName: 'Sample house', sharePct: 75, initialValue: 500000, initialDate: '2020-01-01' })
  store.addAsset({ kind: AssetKind.PrivateInvestment, displayName: 'Sample startup', initialValue: 10000, initialDate: '2020-01-01' })
  store.addAsset({ kind: AssetKind.LentOut, displayName: 'Loan to a friend', initialValue: 700, initialDate: '2020-01-01' })
  store.addDebt({ displayName: 'Sample mortgage', linkedAssetId: house, initialValue: 300000, initialDate: '2020-01-01' })
  vault.isDirty = false
}

describe('net worth page', () => {
  let wrapper: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
  })

  it('shows an unlock prompt when the vault is locked', () => {
    const vault = useVaultStore()
    vault.payload = createPayload()
    vault.status = VaultStatus.LOCKED

    wrapper = mount(NetWorthPage, { global: { stubs } })

    expect(wrapper.text()).toContain('Unlock your vault to view your net worth.')
  })

  it('shows an empty state with no assets or debts', () => {
    const vault = useVaultStore()
    vault.payload = createPayload()
    vault.status = VaultStatus.UNLOCKED

    wrapper = mount(NetWorthPage, { global: { stubs } })

    expect(wrapper.text()).toContain('No assets or debts yet.')
  })

  it('shows Net worth, Investable assets and the lists', () => {
    seed()

    wrapper = mount(NetWorthPage, { global: { stubs } })

    // 375,000 house + 10,000 startup - 300,000 mortgage
    expect(wrapper.find('[data-testid="net-worth"]').text()).toBe('$85,000.00')
    expect(wrapper.find('[data-testid="investable"]').text()).toBe('$10,000.00')
    const text = wrapper.text()
    expect(text).toContain('Sample house')
    expect(text).toContain('Sample mortgage')
    expect(text).toContain('Paid for Sample house')
    expect(text).toContain('Under the total')
    expect(text).toContain('Loan to a friend')
  })

  it('shows the Update balances button', () => {
    seed()

    wrapper = mount(NetWorthPage, { global: { stubs } })

    expect(wrapper.findAll('button').some((b) => b.text() === 'Update balances')).toBe(true)
  })
})

describe('update balances page', () => {
  let wrapper: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    setActivePinia(createPinia())
    seed()
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
  })

  it('lists every typed asset and debt with the age of its value', () => {
    wrapper = mount(UpdateBalancesPage, { global: { stubs } })

    const text = wrapper.text()
    expect(text).toContain('Sample house')
    expect(text).toContain('Sample startup')
    expect(text).toContain('Loan to a friend')
    expect(text).toContain('Sample mortgage')
    expect(text).toContain('days old')
    expect(text).toContain('$500,000.00')
  })

  it('saves the typed values in one pass and clears the inputs', async () => {
    const vault = useVaultStore()
    wrapper = mount(UpdateBalancesPage, { global: { stubs } })

    await wrapper.find('input[aria-label="New value for Sample house"]').setValue('520,000')
    await wrapper.find('input[aria-label="New value for Sample mortgage"]').setValue('295000')
    const save = wrapper.findAll('button').find((b) => b.text() === 'Save values')
    await save!.trigger('click')

    const latest = vault.payload!.valuations.filter((v) => v.date !== '2020-01-01')
    expect(latest.map((v) => v.value).sort((a, b) => a - b)).toEqual([295000, 520000])
    expect(new Set(latest.map((v) => v.date)).size).toBe(1)
    expect(wrapper.text()).toContain('Saved 2 values')
    expect((wrapper.find('input[aria-label="New value for Sample house"]').element as HTMLInputElement).value).toBe('')
    expect(vault.isDirty).toBe(true)
  })

  it('shows an error and saves nothing when a value is not a number', async () => {
    const vault = useVaultStore()
    wrapper = mount(UpdateBalancesPage, { global: { stubs } })

    await wrapper.find('input[aria-label="New value for Sample house"]').setValue('abc')
    const save = wrapper.findAll('button').find((b) => b.text() === 'Save values')
    await save!.trigger('click')

    expect(wrapper.find('[role="alert"]').text()).toContain('not a valid value')
    expect(vault.payload!.valuations).toHaveLength(4)
  })

  it('does not enable Save until a value is typed', () => {
    wrapper = mount(UpdateBalancesPage, { global: { stubs } })

    const save = wrapper.findAll('button').find((b) => b.text() === 'Save values')
    expect(save!.attributes('disabled')).toBeDefined()
  })
})
