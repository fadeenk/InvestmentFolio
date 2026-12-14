import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import IncomePage from '~/pages/income.vue'
import { useVaultStore } from '~/stores/vault.store'
import { CostBasisMethod, DateFormat, Theme, TimeRange, TransactionType } from '~/types/enums'
import { VaultStatus, type VaultPayload } from '~/types/vault'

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
  return mount(IncomePage, {
    global: {
      stubs: {
        NuxtLink: { template: '<a><slot /></a>' },
        UButton: {
          props: ['label'],
          template: '<button>{{ label }}</button>',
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
      },
    },
  })
}

describe('income page', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const vault = useVaultStore()
    vault.payload = createPayload()
    vault.status = VaultStatus.UNLOCKED
  })

  it('renders income summaries and monthly grid', () => {
    const vault = useVaultStore()
    vault.payload!.dividends = [
      {
        id: 'inc-1',
        accountId: 'acc-1',
        transactionId: 'tx-1',
        date: '2026-02-01',
        symbol: 'AAPL',
        incomeType: TransactionType.Dividend,
        amount: 25,
        taxYear: 2026,
      },
    ]

    const wrapper = mountPage()
    const text = wrapper.text()

    expect(text).toContain('income')
    expect(text).toContain('Year-over-year')
    expect(text).toContain('Income by security')
    expect(text).toContain('AAPL')
    expect(text).toContain('Monthly calendar')
  })
})
