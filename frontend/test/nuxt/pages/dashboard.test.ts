import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import DashboardPage from '~/pages/dashboard.vue'
import { useDataStore } from '~/stores/data.store'
import { useVaultStore } from '~/stores/vault.store'
import { AccountType, AssetType, Bank, CostBasisMethod, DateFormat, Theme, TimeRange, TransactionType, AssetKind, ValuationMode } from '~/types/enums'
import { TermType, VaultStatus, type Account, type VaultPayload } from '~/types/vault'
import { billBuy } from '../../helpers/stock'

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

function investmentAccount(id: string, displayName: string, closedOn: string | null, balances: [string, number][]): VaultPayload['assets'][number] {
  return {
    id,
    kind: AssetKind.Investment,
    ownerId: 'owner-me',
    sharePct: 100,
    investable: true,
    valuationMode: ValuationMode.Calculated,
    currency: 'USD',
    closedOn,
    notes: '',
    bank: Bank.OTHER,
    type: AccountType.BROKERAGE,
    displayName,
    accountNumber: '0000',
    currentBalance: 0,
    cashBalance: 0,
    lastUpdatedAt: '2026-06-03T10:00:00.000Z',
    balanceHistory: balances.map(([date, balance]) => ({ date, balance })),
  }
}

function mountDashboard() {
  return mount(DashboardPage, {
    global: {
      stubs: {
        NuxtLink: { template: '<a><slot /></a>' },
        UPopover: { template: '<div><slot /></div>' },
        UButton: {
          props: ['label'],
          template: '<button>{{ label }}</button>',
        },
        USelectMenu: {
          props: ['modelValue', 'items'],
          template: '<select><option v-for="item in items" :key="item.value" :value="item.value">{{ item.label }}</option></select>',
        },
        USwitch: { props: ['modelValue', 'label'], template: '<label>{{ label }}</label>' },
        DashboardPortfolioChart: { template: '<div />' },
        DashboardAllocationChart: { template: '<div />' },
        DashboardBalancesChart: { template: '<div />' },
        DashboardIncomeChart: { template: '<div />' },
        DashboardPerformanceChart: { props: ['data'], template: '<div data-testid="perf-chart">{{ JSON.stringify(data) }}</div>' },
      },
    },
  })
}

describe('dashboard page', () => {
  let wrapper: ReturnType<typeof mountDashboard>

  beforeEach(() => {
    setActivePinia(createPinia())

    const vault = useVaultStore()
    vault.payload = createPayload()
    vault.status = VaultStatus.LOCKED
  })

  afterEach(() => {
    wrapper?.unmount()
  })

  it('shows unlock prompt when vault is locked', () => {
    wrapper = mountDashboard()

    expect(wrapper.text()).toContain('Unlock your vault to view account and position data.')
    expect(wrapper.text()).toContain('Go to vault')
  })

  it('shows empty-state table messages when unlocked with no data', () => {
    const vault = useVaultStore()
    vault.status = VaultStatus.UNLOCKED

    wrapper = mountDashboard()

    expect(wrapper.text()).not.toContain('Unlock your vault')
    expect(wrapper.text()).toContain('No accounts found.')
    expect(wrapper.find('[data-testid="perf-chart"]').exists()).toBe(true)
  })

  it('keeps its content while the vault is being saved', () => {
    useVaultStore().status = VaultStatus.SAVING

    wrapper = mountDashboard()

    expect(wrapper.text()).not.toContain('Unlock your vault')
    expect(wrapper.text()).toContain('No accounts found.')
  })

  it('shows the note icon only on the account that has a note', () => {
    const vault = useVaultStore()
    const noted = { ...investmentAccount('acc-1', 'Sample brokerage', null, []), notes: 'Opened in 2019' }
    vault.payload = { ...createPayload(), assets: [noted, investmentAccount('acc-2', 'Sample IRA', null, [])] }
    vault.status = VaultStatus.UNLOCKED

    wrapper = mountDashboard()

    const rows = wrapper.findAll('[data-testid="accounts-table"] tbody tr')
    expect(rows.map((row) => row.findAll('[aria-label^="Note: "]').map((b) => b.attributes('aria-label')))).toEqual([['Note: Sample brokerage'], []])
  })

  it('renders account and position rows with computed summary values', () => {
    const vault = useVaultStore()
    const payload = createPayload()

    payload.assets = [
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
        displayName: 'Main Brokerage',
        accountNumber: '1234',
        currentBalance: 10000,
        cashBalance: 1200,
        lastUpdatedAt: '2026-06-03T10:00:00.000Z',
      },
      {
        id: 'acc-2',
        kind: AssetKind.Investment,
        ownerId: 'owner-me',
        sharePct: 100,
        investable: true,
        valuationMode: ValuationMode.Calculated,
        currency: 'USD',
        closedOn: null,
        notes: '',
        bank: Bank.OTHER,
        type: AccountType.TRADITIONAL,
        displayName: 'Legacy IRA',
        accountNumber: '9999',
        currentBalance: 5000,
        cashBalance: 300,
        lastUpdatedAt: '2026-06-03T10:00:00.000Z',
      },
    ]

    payload.positions = [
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
        dayGainLoss: 5,
        dayGainLossPct: 0.42,
        costBasisMethod: CostBasisMethod.FIFO,
        snapshotAt: '2026-06-03T10:00:00.000Z',
      },
      {
        id: 'pos-2',
        accountId: 'acc-2',
        symbol: 'MSFT',
        assetType: AssetType.Stock,
        quantity: 5,
        avgCost: 200,
        currentPrice: 240,
        marketValue: 1200,
        unrealizedGainLoss: 200,
        unrealizedGainLossPct: 20,
        dayGainLoss: 4,
        dayGainLossPct: 0.33,
        costBasisMethod: CostBasisMethod.FIFO,
        snapshotAt: '2026-06-03T10:00:00.000Z',
      },
    ]

    vault.payload = payload
    vault.status = VaultStatus.UNLOCKED

    wrapper = mountDashboard()
    const text = wrapper.text()

    expect(text).not.toContain('Unlock your vault')
    expect(text).toContain('Main Brokerage')
    expect(text).toContain('Legacy IRA')
  })

  it('explains cash below 0 in the row of its account', () => {
    const vault = useVaultStore()
    vault.status = VaultStatus.UNLOCKED
    vault.payload = createPayload()
    vault.payload.assets = [
      { ...investmentAccount('acc-a', 'Sample bills', null, []), cashBalance: -900 } as Account,
      { ...investmentAccount('acc-b', 'Sample gap', null, []), cashBalance: -900 } as Account,
      { ...investmentAccount('acc-c', 'Sample cash', null, []), cashBalance: 900 } as Account,
    ]
    vault.payload.transactions = [billBuy(1000, 0.97, '2026-06-30', { accountId: 'acc-a' }), billBuy(500, 0.97, '2026-06-30', { accountId: 'acc-b' })]

    const rows = mountDashboard()
      .findAll('[data-testid="accounts-table"] tbody tr')
      .map((row) => row.text())

    expect(rows[0]).toContain('Includes purchases that have not settled')
    expect(rows[1]).toContain('Cash is below 0. A record may be missing.')
    expect(rows[2]).not.toMatch(/settled|missing/)
  })

  it('keeps a hidden closed account in the value history before it closed', () => {
    const vault = useVaultStore()
    const payload = createPayload()
    payload.assets = [
      investmentAccount('old', 'Sample old 401k', '2024-02-01', [['2024-01-01', 1000]]),
      investmentAccount('new', 'Sample new IRA', null, [
        ['2024-01-01', 0],
        ['2024-03-01', 1000],
      ]),
    ]
    vault.payload = payload
    vault.status = VaultStatus.UNLOCKED
    useDataStore().selectTimeRange(TimeRange.ALL)

    wrapper = mountDashboard()

    expect(wrapper.text()).not.toContain('Sample old 401k')
    expect(JSON.parse(wrapper.find('[data-testid="perf-chart"]').text())).toEqual([
      { date: '2024-01-01', value: 1000 },
      { date: '2024-03-01', value: 1000 },
    ])
  })

  it('lists only investment accounts: cash and crypto accounts are left out of the table, the menu and the history', () => {
    const vault = useVaultStore()
    const payload = createPayload()
    payload.assets = [
      investmentAccount('stock', 'Sample brokerage', null, [['2024-01-01', 1000]]),
      { ...(investmentAccount('cash', 'Sample savings', null, [['2024-01-01', 500]]) as Account), kind: AssetKind.Cash, type: AccountType.CASH },
      { ...(investmentAccount('coin', 'Sample wallet', null, [['2024-01-01', 300]]) as Account), kind: AssetKind.Crypto },
    ]
    vault.payload = payload
    vault.status = VaultStatus.UNLOCKED
    useDataStore().selectTimeRange(TimeRange.ALL)

    wrapper = mountDashboard()

    expect(wrapper.text()).toContain('Sample brokerage')
    expect(wrapper.text()).not.toContain('Sample savings')
    expect(wrapper.text()).not.toContain('Sample wallet')
    expect(JSON.parse(wrapper.find('[data-testid="perf-chart"]').text())).toEqual([{ date: '2024-01-01', value: 1000 }])
  })

  it('leaves crypto sales and cash-account interest out of the year-to-date cards', () => {
    const vault = useVaultStore()
    const payload = createPayload()
    const year = new Date().getFullYear()
    payload.assets = [
      investmentAccount('stock', 'Sample brokerage', null, []),
      { ...(investmentAccount('cash', 'Sample savings', null, []) as Account), kind: AssetKind.Cash, type: AccountType.CASH },
      { ...(investmentAccount('coin', 'Sample wallet', null, []) as Account), kind: AssetKind.Crypto },
    ]
    const lot = (id: string, accountId: string, gain: number): VaultPayload['closedLots'][number] =>
      ({ id, accountId, realizedGainLoss: gain, termType: TermType.LONG_TERM, taxYear: year }) as VaultPayload['closedLots'][number]
    const income = (id: string, accountId: string, amount: number): VaultPayload['dividends'][number] =>
      ({ id, accountId, incomeType: TransactionType.Interest, amount, taxYear: year }) as VaultPayload['dividends'][number]
    payload.closedLots = [lot('l1', 'stock', 100), lot('l2', 'coin', 5000)]
    payload.dividends = [income('d1', 'stock', 7), income('d2', 'cash', 900)]
    vault.payload = payload
    vault.status = VaultStatus.UNLOCKED

    wrapper = mountDashboard()

    const text = wrapper.text()
    expect(text).toContain('$100.00')
    expect(text).not.toContain('$5,100.00')
    expect(text).toContain('$7.00')
    expect(text).not.toContain('$907.00')
  })

  it('keeps a stock account in the value history on weekend dates that only a crypto account has points for', () => {
    const vault = useVaultStore()
    const payload = createPayload()
    // 2024-06-07 is a Friday, 06-08 a Saturday, 06-09 a Sunday, 06-10 a Monday.
    payload.assets = [
      investmentAccount('stock', 'Sample brokerage', null, [
        ['2024-06-07', 1000],
        ['2024-06-10', 1010],
      ]),
      investmentAccount('coin', 'Sample crypto', null, [
        ['2024-06-07', 200],
        ['2024-06-08', 210],
        ['2024-06-09', 220],
        ['2024-06-10', 230],
      ]),
    ]
    vault.payload = payload
    vault.status = VaultStatus.UNLOCKED
    useDataStore().selectTimeRange(TimeRange.ALL)

    wrapper = mountDashboard()

    expect(JSON.parse(wrapper.find('[data-testid="perf-chart"]').text())).toEqual([
      { date: '2024-06-07', value: 1200 },
      { date: '2024-06-08', value: 1210 },
      { date: '2024-06-09', value: 1220 },
      { date: '2024-06-10', value: 1240 },
    ])
  })
})
