import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import TransactionsPage from '~/pages/transactions.vue'
import { useVaultStore } from '~/stores/vault.store'
import {
  AccountType,
  AssetType,
  Bank,
  CostBasisMethod,
  DateFormat,
  ImportSource,
  Theme,
  TimeRange,
  TransactionType,
  AssetKind,
  ValuationMode,
} from '~/types/enums'
import { VaultStatus, type VaultPayload } from '~/types/vault'
import { buy, stockPayload } from '../../helpers/stock'

function createPayload(): VaultPayload {
  const now = new Date().toISOString()

  return {
    schemaVersion: 5,
    createdAt: now,
    lastSyncedAt: null,
    owners: [{ id: 'owner-me', name: 'Me' }],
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
    afterTaxSettings: { longTermRatePct: 15, shortTermRatePct: 24, incomeRatePct: 22, propertySaleCostPct: 8 },
    reminderDays: { property: 90, vehicle: 180, 'private-investment': 180, 'lent-out': 90 },
    exchangeConnections: [],
    worthlessCoins: [],
    fundData: {},
    fundOverrides: {},
    insuranceLimits: {},
    metadata: {
      displayPreferences: {
        theme: Theme.SYSTEM,
        currencyFormat: 'USD',
        dateFormat: DateFormat.MM_DD_YYYY,
        defaultAccountFilter: null,
        defaultCostBasisMethod: CostBasisMethod.FIFO,
        defaultTimeRange: TimeRange.YTD,
      },
      costBasisMethodByAccount: {},
      lastSavedAt: null,
    },
  }
}

function mountPage() {
  return mount(TransactionsPage, {
    global: {
      stubs: {
        NuxtLink: { template: '<a><slot /></a>' },
        UButton: {
          props: ['label'],
          emits: ['click'],
          template: '<button @click="$emit(\'click\')">{{ label }}</button>',
        },
        UModal: {
          template: '<div><slot name="body" /><slot name="footer" /></div>',
        },
        USelect: {
          props: ['modelValue', 'items'],
          template: '<select><option v-for="item in items" :key="item.value" :value="item.value">{{ item.label }}</option></select>',
        },
        USelectMenu: {
          props: ['modelValue', 'items'],
          template: '<select><option v-for="item in items" :key="item.value" :value="item.value">{{ item.label }}</option></select>',
        },
        USwitch: { props: ['modelValue', 'label'], template: '<label>{{ label }}</label>' },
        UInput: {
          props: ['modelValue', 'type'],
          emits: ['update:modelValue'],
          template: '<input :type="type ?? \'text\'" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
        },
      },
    },
  })
}

describe('transactions page', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const vault = useVaultStore()
    vault.payload = createPayload()
    vault.status = VaultStatus.UNLOCKED
  })

  it('renders transaction tabs and rows', () => {
    const vault = useVaultStore()
    vault.payload!.assets = [
      {
        id: 'acc-1',
        kind: AssetKind.Investment,
        ownerId: 'owner-me',
        sharePct: 100,
        investable: true,
        valuationMode: ValuationMode.Calculated,
        currency: 'USD',
        closedOn: null,
        notes: '',
        bank: Bank.OTHER,
        type: AccountType.BROKERAGE,
        displayName: 'Manual Account',
        accountNumber: '4321',
        currentBalance: 1000,
        cashBalance: 1000,
        lastUpdatedAt: '2026-06-05T10:00:00.000Z',
      },
    ]

    vault.payload!.transactions = [
      {
        id: 'tx-1',
        externalId: null,
        accountId: 'acc-1',
        type: TransactionType.Buy,
        assetType: AssetType.Stock,
        symbol: 'AAPL',
        description: 'Buy Apple',
        quantity: 2,
        price: 100,
        date: '2026-06-01',
        fees: 1,
        importSource: ImportSource.MANUAL,
        importedAt: '2026-06-01T10:00:00.000Z',
        notes: null,
        matchedLotIds: [],
      },
    ]

    const wrapper = mountPage()
    const text = wrapper.text()

    expect(text).toContain('Transactions')
    expect(text).toContain('Trades')
    expect(text).toContain('AAPL')
    expect(text).toContain('Buy Apple')
  })

  it('filters by symbol when a saved record has no symbol', async () => {
    useVaultStore().payload = stockPayload([
      { ...buy(1, 10, '2026-06-01'), symbol: undefined as unknown as string, description: 'No symbol here' },
      { ...buy(2, 20, '2026-06-02'), description: 'Fund with a symbol' },
    ])
    const wrapper = mountPage()
    expect(wrapper.text()).toContain('No symbol here')

    await wrapper.find('input[aria-label="Filter by symbol"]').setValue('abcd')

    expect(wrapper.text()).toContain('Fund with a symbol')
    expect(wrapper.text()).not.toContain('No symbol here')
  })
})
