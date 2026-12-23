import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import PositionsPage from '~/pages/positions.vue'
import { useVaultStore } from '~/stores/vault.store'
import { AccountType, AssetType, Bank, CostBasisMethod, DateFormat, Theme, TimeRange, AssetKind, ValuationMode } from '~/types/enums'
import { VaultStatus, type Transaction, type VaultPayload } from '~/types/vault'
import { recalculateDerivedDataFromTransactions } from '~/utils/ledger'
import { billBuy, billMatured, buy, sell, sharesIn, stockAccount, stockPayload } from '../../helpers/stock'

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
        UInput: {
          props: ['modelValue', 'type'],
          emits: ['update:modelValue'],
          template: '<input :type="type ?? \'text\'" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
        },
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

describe('positions page: shares that moved', () => {
  function openPage(transactions: Transaction[]) {
    setActivePinia(createPinia())
    const vault = useVaultStore()
    vault.payload = stockPayload(transactions, { assets: [stockAccount('acc1', { displayName: 'Main' })] })
    recalculateDerivedDataFromTransactions(vault.payload)
    vault.status = VaultStatus.UNLOCKED
    return { vault, page: mountPage() }
  }

  type Page = ReturnType<typeof mountPage>
  const button = (page: Page, label: string) => page.findAll('button').find((b) => b.text() === label)!
  const year = new Date().getFullYear()

  it('asks about shares the account already held, and the question leaves after the answer', async () => {
    const { vault, page } = openPage([buy(10, 100, '2026-01-05'), sharesIn(10, '2026-02-05')])
    const list = page.get('[data-testid="check-records"]')
    expect(list.text()).toContain('10 ABCD arrived in Main, which already held 10 from earlier purchases.')
    expect(list.text()).toContain('Are these the same shares?')

    await button(page, 'Yes').trigger('click')

    expect(page.find('[data-testid="check-records"]').exists()).toBe(false)
    expect(vault.payload!.positions[0]!.quantity).toBe(10)

    await button(page, 'Change answer').trigger('click')

    expect(page.find('[data-testid="check-records"]').exists()).toBe(true)
    await button(page, 'No').trigger('click')
    expect(page.find('[data-testid="check-records"]').exists()).toBe(false)
    expect(vault.payload!.positions[0]!.quantity).toBe(20)
  })

  it('asks about shares that an older version counted as arrived', async () => {
    const { vault, page } = openPage([buy(10, 100, '2026-01-05'), sharesIn(-4, '2026-02-05')])
    expect(page.get('[data-testid="check-records"]').text()).toContain('Did these shares leave the account?')

    await button(page, 'Yes').trigger('click')

    expect(vault.payload!.positions[0]!.quantity).toBe(6)
  })

  it('lets the user take back the answer that shares left', async () => {
    const { vault, page } = openPage([buy(10, 100, '2026-01-05'), sharesIn(-4, '2026-02-05')])
    await button(page, 'Yes').trigger('click')
    expect(page.get('[data-testid="answered-records"]').text()).toContain('left the account')

    await button(page, 'Change answer').trigger('click')

    expect(vault.payload!.positions[0]!.quantity).toBe(14)
    expect(page.get('[data-testid="check-records"]').text()).toContain('Did these shares leave the account?')
  })

  it('says that a cost is missing, and takes the cost and the purchase date', async () => {
    const { vault, page } = openPage([sharesIn(10, '2026-02-05')])
    expect(page.text()).toContain('Cost missing')

    await button(page, 'Show').trigger('click')
    await button(page, 'Add cost').trigger('click')
    const [cost, date] = page.findAll('[data-testid="lot-cost"] input')
    await cost!.setValue('1,500')
    await date!.setValue('2021-05-04')
    await page.get('[data-testid="lot-cost"] form').trigger('submit')

    expect(vault.payload!.transactions[0]!.securityTransfer).toEqual({ sameShares: null, costBasis: 1500, acquiredOn: '2021-05-04' })
    expect(page.text()).not.toContain('Cost missing')
    expect(button(page, 'Edit cost').exists()).toBe(true)
    expect(page.text()).toContain('05/04/2021')
  })

  it('keeps the form open and says why when the purchase date is after the transfer', async () => {
    const { vault, page } = openPage([sharesIn(10, '2026-02-05')])
    await button(page, 'Show').trigger('click')
    await button(page, 'Add cost').trigger('click')
    const [cost, date] = page.findAll('[data-testid="lot-cost"] input')
    await cost!.setValue('1500')
    await date!.setValue('2026-02-06')
    await page.get('[data-testid="lot-cost"] form').trigger('submit')

    expect(page.get('[role="alert"]').text()).toContain('on or before')
    expect(vault.payload!.transactions[0]!.securityTransfer!.costBasis).toBeNull()
  })

  it('shows "Gain unknown" for a sale of shares with no cost, and T-bill interest beside the gain', async () => {
    const { page } = openPage([
      sharesIn(10, `${year - 1}-02-05`),
      sell(4, 120, `${year}-01-05`),
      billBuy(10000, 0.98, `${year - 1}-10-01`),
      billMatured(10000, `${year}-01-06`),
    ])

    await button(page, 'Closed positions').trigger('click')

    const rows = page.findAll('[data-testid="closed-lots"] tbody tr').map((row) => row.text())
    expect(rows[0]).toContain('Gain unknown')
    expect(rows[0]).toContain(`01/05/${year}`)
    expect(rows[0]).toContain('Add cost')
    expect(rows[0]).not.toContain('$0.00')
    expect(rows[1]).toContain('Interest $200.00')
  })
})
