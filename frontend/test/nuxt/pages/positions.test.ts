import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import PositionsPage from '~/pages/positions.vue'
import { useVaultStore } from '~/stores/vault.store'
import { AccountType, AssetType, Bank, CostBasisMethod, DateFormat, Theme, TimeRange, AssetKind, ValuationMode } from '~/types/enums'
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
  return mount(PositionsPage, {
    global: {
      stubs: {
        NuxtLink: { template: '<a><slot /></a>' },
        UButton: {
          props: ['label'],
          emits: ['click'],
          template: '<button @click="$emit(\'click\')">{{ label }}</button>',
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

describe('positions page', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const vault = useVaultStore()
    vault.payload = createPayload()
    vault.status = VaultStatus.UNLOCKED
  })

  it('renders open positions and cost basis controls', () => {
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
        displayName: 'Main',
        accountNumber: '1234',
        currentBalance: 5000,
        cashBalance: 200,
        lastUpdatedAt: '2026-06-05T10:00:00.000Z',
      },
    ]
    vault.payload!.positions = [
      {
        id: 'pos-1',
        accountId: 'acc-1',
        symbol: 'AAPL',
        assetType: AssetType.Stock,
        quantity: 10,
        avgCost: 100,
        currentPrice: 120,
        marketValue: 1200,
        unrealizedGainLoss: 200,
        unrealizedGainLossPct: 20,
        dayGainLoss: 8,
        dayGainLossPct: 0.67,
        costBasisMethod: CostBasisMethod.FIFO,
        snapshotAt: '2026-06-05T10:00:00.000Z',
      },
    ]

    const wrapper = mountPage()
    const text = wrapper.text()

    expect(text).toContain('positions')
    expect(text).toContain('AAPL')
    expect(text).toContain('Open positions')
  })
})
