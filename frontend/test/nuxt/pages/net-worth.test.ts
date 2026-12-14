import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import NetWorthPage from '~/pages/net-worth/index.vue'
import UpdateBalancesPage from '~/pages/net-worth/update.vue'
import { useDataStore } from '~/stores/data.store'
import { useNetWorthStore } from '~/stores/netWorth.store'
import { useVaultStore } from '~/stores/vault.store'
import { AccountType, AssetKind, Bank, CostBasisMethod, DateFormat, Metal, Theme, TimeRange, WeightUnit } from '~/types/enums'
import { VaultStatus, type VaultPayload } from '~/types/vault'
import { todayISO } from '~/utils/netWorth'

function createPayload(): VaultPayload {
  return {
    schemaVersion: 5,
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
  UIcon: { template: '<span />' },
  UPopover: { template: '<div><slot /></div>' },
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

  it('shows the interest rate of each Debt, and nothing for a Debt with no rate', () => {
    seed()
    const store = useNetWorthStore()
    store.addDebt({ displayName: 'Sample car loan', interestRatePct: 2.625, initialValue: 9000, initialDate: '2020-01-01' })
    store.addDebt({ displayName: 'Sample line of credit', interestRatePct: 2.5, initialValue: 100, initialDate: '2020-01-01' })

    wrapper = mount(NetWorthPage, { global: { stubs } })

    expect(wrapper.findAll('[data-testid="debt-rate"]').map((c) => c.text())).toEqual(['', '2.625%', '2.50%'])
  })

  it('lists jewelry in its own section, held and sold, and not in the other lists', async () => {
    seed()
    const store = useNetWorthStore()
    const vault = useVaultStore()
    // 3110.34768 per troy ounce is 100 per gram of pure gold.
    vault.payload!.priceHistory['GC=F'] = [{ date: '2025-06-01', close: 3110.34768 }]
    store.addAsset({
      kind: AssetKind.PreciousMetals,
      displayName: 'Sample bracelet',
      investable: false,
      metal: { metal: Metal.Gold, weight: 10, unit: WeightUnit.Gram, purityPct: 87.5 },
      purchasedOn: '2020-03-01',
      purchaseCost: 600,
    })
    const sold = store.addAsset({ kind: AssetKind.PreciousMetals, displayName: 'Sample sold chain', investable: false, purchaseCost: 900 })
    store.setAssetClosed(sold, '2024-01-10')
    store.updateAsset(sold, { soldPrice: 1250 })
    store.addAsset({ kind: AssetKind.PreciousMetals, displayName: 'Sample bar', investable: true })

    wrapper = mount(NetWorthPage, { global: { stubs } })

    const section = wrapper.find('[data-testid="jewelry"]')
    expect(section.findAll('[data-testid="jewelry-row"]').map((r) => r.find('p').text())).toEqual(['Sample bracelet', 'Sample sold chain'])
    expect(section.findAll('[data-testid="jewelry-net"]').map((c) => c.text())).toEqual(['$275.00', '$350.00'])
    expect(section.find('[data-testid="jewelry-held-total"]').text()).toBe('$875.00')
    expect(section.find('[data-testid="gold-per-gram"]').text()).toContain('24K $100.00')
    expect(section.find('[data-testid="gold-per-gram"]').text()).toContain('21K $87.50')
    // The investable bar stays in Assets; no jewelry is in Assets or Closed assets.
    const otherText = wrapper.text().replace(section.text(), '')
    expect(otherText).toContain('Sample bar')
    expect(otherText).not.toContain('Sample bracelet')
    expect(otherText).not.toContain('Sample sold chain')
    // 375,000 house + 10,000 startup + 875 bracelet - 300,000 mortgage
    expect(wrapper.find('[data-testid="net-worth"]').text()).toBe('$85,875.00')
  })

  it('offers Add jewelry before the first piece exists, and only in the Jewelry section after', () => {
    seed()

    wrapper = mount(NetWorthPage, { global: { stubs } })
    expect(wrapper.findAll('button').filter((b) => b.text() === 'Add jewelry')).toHaveLength(1)
    expect(wrapper.find('[data-testid="jewelry"]').exists()).toBe(false)

    useNetWorthStore().addAsset({ kind: AssetKind.PreciousMetals, displayName: 'Sample ring', investable: false })
    wrapper.unmount()
    wrapper = mount(NetWorthPage, { global: { stubs } })

    const addButtons = wrapper.findAll('button').filter((b) => b.text() === 'Add jewelry')
    expect(addButtons).toHaveLength(1)
    expect(
      wrapper
        .find('[data-testid="jewelry"]')
        .findAll('button')
        .some((b) => b.text() === 'Add jewelry'),
    ).toBe(true)
  })

  it('shows the silver price next to the gold price, no karat for silver, and no Net for a piece with no value yet', () => {
    seed()
    const store = useNetWorthStore()
    const vault = useVaultStore()
    // 31.1034768 per troy ounce is 1 per gram of pure silver.
    vault.payload!.priceHistory['SI=F'] = [{ date: '2025-06-01', close: 31.1034768 }]
    vault.payload!.priceHistory['GC=F'] = [{ date: '2025-06-01', close: 3110.34768 }]
    store.addAsset({
      kind: AssetKind.PreciousMetals,
      displayName: 'Sample silver tray',
      investable: false,
      metal: { metal: Metal.Silver, weight: 500, unit: WeightUnit.Gram, purityPct: 100 },
      purchaseCost: 300,
    })
    store.addAsset({ kind: AssetKind.PreciousMetals, displayName: 'Sample new ring', investable: false, purchaseCost: 200 })

    wrapper = mount(NetWorthPage, { global: { stubs } })

    const section = wrapper.find('[data-testid="jewelry"]')
    expect(section.find('[data-testid="silver-per-gram"]').text()).toContain('Silver per gram: $1.00')
    const rows = section.findAll('[data-testid="jewelry-row"]')
    expect(rows.map((r) => r.find('p').text())).toEqual(['Sample new ring', 'Sample silver tray'])
    expect(rows[1]!.text()).toContain('100%')
    expect(rows[1]!.text()).not.toContain('24K')
    expect(section.findAll('[data-testid="jewelry-net"]').map((c) => c.text())).toEqual(['', '$200.00'])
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
    await wrapper.find('[data-testid="save-update"]').trigger('click')
    await flushPromises()

    const latest = vault.payload!.valuations.filter((v) => v.date !== '2020-01-01')
    expect(latest.map((v) => v.value).sort((a, b) => a - b)).toEqual([295000, 520000])
    expect(new Set(latest.map((v) => v.date)).size).toBe(1)
    // The test vault has no file handle, so the file is downloaded. Share 75% of the house: +15,000, and +5,000 from the mortgage.
    expect(wrapper.find('[data-testid="save-success"]').text()).toContain('Values saved')
    expect(wrapper.find('[data-testid="save-success"]').text()).toContain('+$20,000.00')
    expect((wrapper.find('input[aria-label="New value for Sample house"]').element as HTMLInputElement).value).toBe('')
    expect(vault.isDirty).toBe(true)
  })

  it('reads a change from the last value and shows what Net worth becomes', async () => {
    const vault = useVaultStore()
    wrapper = mount(UpdateBalancesPage, { global: { stubs } })

    await wrapper.find('input[aria-label="New value for Sample house"]').setValue('+10%')

    expect(wrapper.text()).toContain('= $550,000.00')
    expect(wrapper.find('[data-testid="save-bar-text"]').text()).toContain('+$37,500.00')
    await wrapper.find('[data-testid="save-update"]').trigger('click')
    await flushPromises()
    expect(vault.payload!.valuations.some((v) => v.value === 550000)).toBe(true)
  })

  it('marks a value that is not a number in its own row, saves nothing and keeps the other text', async () => {
    const vault = useVaultStore()
    wrapper = mount(UpdateBalancesPage, { global: { stubs } })

    await wrapper.find('input[aria-label="New value for Sample house"]').setValue('abc')
    await wrapper.find('input[aria-label="New value for Sample mortgage"]').setValue('295000')

    expect(wrapper.find('input[aria-label="New value for Sample house"]').attributes('aria-invalid')).toBe('true')
    expect(wrapper.find('[data-testid="save-update"]').attributes('disabled')).toBeDefined()
    expect((wrapper.find('input[aria-label="New value for Sample mortgage"]').element as HTMLInputElement).value).toBe('295000')
    expect(vault.payload!.valuations).toHaveLength(4)
  })

  it('does not enable Save until a value is typed', () => {
    wrapper = mount(UpdateBalancesPage, { global: { stubs } })

    expect(wrapper.find('[data-testid="save-update"]').attributes('disabled')).toBeDefined()
  })
})

function buttonLabelled(wrapper: ReturnType<typeof mount>, label: string) {
  const button = wrapper.findAll('button').find((b) => b.text() === label)
  if (!button) throw new Error(`No button labelled ${label}`)
  return button
}

describe('net worth page: kind sections and insurance limits', () => {
  let wrapper: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
  })

  /** Two made-up savings accounts at one bank: 400,000 together, 150,000 over the FDIC limit. */
  function seedBank(): void {
    seed()
    const data = useDataStore()
    data.addAccount({
      bank: Bank.OTHER,
      type: AccountType.CASH,
      displayName: 'Sample savings A',
      accountNumber: '1111',
      institution: 'Sample Bank',
      initialBalance: 200_000,
    })
    data.addAccount({
      bank: Bank.OTHER,
      type: AccountType.CASH,
      displayName: 'Sample savings B',
      accountNumber: '2222',
      institution: 'sample bank',
      initialBalance: 200_000,
    })
    useVaultStore().isDirty = false
  }

  it('shows one section per kind with its subtotal, and closes a section', async () => {
    seedBank()
    wrapper = mount(NetWorthPage, { global: { stubs } })

    const titles = wrapper.findAll('[data-testid="kind-group-toggle"]').map((b) => b.text())
    expect(titles).toEqual(['Cash accounts (2)', 'Property (1)', 'Private investments (1)'])
    expect(wrapper.findAll('[data-testid="kind-group-total"]')[0]!.text()).toBe('$400,000.00')

    await wrapper.findAll('[data-testid="kind-group-toggle"]')[0]!.trigger('click')
    expect(wrapper.findAll('[data-testid="kind-group"]')[0]!.text()).not.toContain('Sample savings A')
  })

  it('adds up the accounts of one bank and warns when they pass the FDIC limit', () => {
    seedBank()
    wrapper = mount(NetWorthPage, { global: { stubs } })

    const rows = wrapper.findAll('[data-testid="insurance-row"]')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.text()).toContain('Sample Bank')
    expect(rows[0]!.find('[data-testid="insurance-over"]').text()).toBe('$150,000.00')
    expect(wrapper.find('[data-testid="insurance-warning"]').text()).toContain('1 over limit')
  })

  it('saves the limit the user types, and the warning goes away', async () => {
    seedBank()
    wrapper = mount(NetWorthPage, { global: { stubs } })

    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Your limit')!
      .trigger('click')
    await wrapper.find('[data-testid="insurance"] input').setValue('$500,000')
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Save')!
      .trigger('click')

    expect(useVaultStore().payload!.insuranceLimits).toEqual({ 'fdic:sample bank': 500_000 })
    expect(wrapper.find('[data-testid="insurance-over"]').text()).toBe('Covered')
    expect(wrapper.find('[data-testid="insurance-warning"]').exists()).toBe(false)
  })
})

describe('net worth page: after-tax view', () => {
  let wrapper: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    setActivePinia(createPinia())
    seed()
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
  })

  it('starts in market value and offers the after-tax view', () => {
    wrapper = mount(NetWorthPage, { global: { stubs } })

    expect(wrapper.find('[data-testid="after-tax-table"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('(after tax)')
    expect(buttonLabelled(wrapper, 'Market value').attributes('aria-pressed')).toBe('true')
    expect(buttonLabelled(wrapper, 'After tax').attributes('aria-pressed')).toBe('false')
  })

  it('shows each Asset after tax and sale costs, and the after-tax totals', async () => {
    wrapper = mount(NetWorthPage, { global: { stubs } })

    await buttonLabelled(wrapper, 'After tax').trigger('click')

    // House: 375,000 counted, 8% sale cost of 500,000 × 75% = 30,000, so 345,000. The startup keeps 10,000. The mortgage stays 300,000.
    expect(wrapper.find('[data-testid="net-worth"]').text()).toBe('$55,000.00')
    expect(wrapper.find('[data-testid="investable"]').text()).toBe('$10,000.00')
    expect(wrapper.find('[data-testid="after-tax-market-total"]').text()).toBe('$385,000.00')
    expect(wrapper.find('[data-testid="after-tax-total"]').text()).toBe('$355,000.00')
    const text = wrapper.text()
    expect(text).toContain('Net worth (after tax)')
    expect(text).toContain('Assets after tax and sale costs')
    expect(text).toContain('Sale costs')
    expect(text).toContain('$345,000.00')
    expect(buttonLabelled(wrapper, 'After tax').attributes('aria-pressed')).toBe('true')
  })

  it('goes back to market value', async () => {
    wrapper = mount(NetWorthPage, { global: { stubs } })

    await buttonLabelled(wrapper, 'After tax').trigger('click')
    await buttonLabelled(wrapper, 'Market value').trigger('click')

    expect(wrapper.find('[data-testid="net-worth"]').text()).toBe('$85,000.00')
    expect(wrapper.find('[data-testid="after-tax-table"]').exists()).toBe(false)
  })

  it('uses the rates of the file', async () => {
    useNetWorthStore().setAfterTaxSettings({ propertySaleCostPct: 0 })
    wrapper = mount(NetWorthPage, { global: { stubs } })

    await buttonLabelled(wrapper, 'After tax').trigger('click')

    expect(wrapper.find('[data-testid="net-worth"]').text()).toBe('$85,000.00')
  })

  it('does not change what the file saves', async () => {
    const vault = useVaultStore()
    const before = JSON.stringify(vault.payload!.valuations)
    wrapper = mount(NetWorthPage, { global: { stubs } })

    await buttonLabelled(wrapper, 'After tax').trigger('click')

    expect(JSON.stringify(vault.payload!.valuations)).toBe(before)
  })
})

describe('net worth page: old-value reminders', () => {
  let wrapper: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    setActivePinia(createPinia())
    seed()
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
  })

  it('lists the typed values that are older than their reminder age', () => {
    wrapper = mount(NetWorthPage, { global: { stubs } })

    const reminders = wrapper.find('[data-testid="reminders"]')
    expect(reminders.exists()).toBe(true)
    expect(reminders.text()).toContain('Values to update')
    expect(reminders.text()).toContain('Sample house')
    expect(reminders.text()).toContain('due after 90 days')
    expect(reminders.text()).toContain('Sample startup')
    expect(reminders.text()).toContain('due after 180 days')
    expect(reminders.text()).toContain('Loan to a friend')
    expect(reminders.text()).not.toContain('Sample mortgage')
  })

  it('shows no reminders when the values are new', () => {
    const store = useNetWorthStore()
    const ids = useVaultStore()
      .payload!.assets.filter((a) => a.kind !== AssetKind.Cash)
      .map((a) => ({ itemId: a.id, value: 1000 }))
    store.saveBalances(todayISO(), ids)

    wrapper = mount(NetWorthPage, { global: { stubs } })

    expect(wrapper.find('[data-testid="reminders"]').exists()).toBe(false)
  })

  it('shows no reminders when the file turns them off', () => {
    useNetWorthStore().setReminderDays({ property: 0, vehicle: 0, 'private-investment': 0, 'lent-out': 0 })

    wrapper = mount(NetWorthPage, { global: { stubs } })

    expect(wrapper.find('[data-testid="reminders"]').exists()).toBe(false)
  })
})

describe('net worth page: precious metals', () => {
  let wrapper: ReturnType<typeof mount> | undefined
  const GOLD = { metal: Metal.Gold, weight: 2, unit: WeightUnit.TroyOunce, purityPct: 99.5 }

  beforeEach(() => {
    setActivePinia(createPinia())
    seed()
    ;(globalThis as typeof globalThis & { __FOLIO_WORKER_URL__?: string }).__FOLIO_WORKER_URL__ = 'https://worker.example'
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
    vi.unstubAllGlobals()
    delete (globalThis as typeof globalThis & { __FOLIO_WORKER_URL__?: string }).__FOLIO_WORKER_URL__
  })

  function answerWith(close: number) {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL) => new Response(JSON.stringify({ symbol: 'GC=F', candles: [{ date: todayISO(), close }] }), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('shows no price line when the file holds no metal', () => {
    wrapper = mount(NetWorthPage, { global: { stubs } })

    expect(wrapper.find('[data-testid="metal-prices"]').exists()).toBe(false)
  })

  it('counts a weighed Asset at the saved price and shows the price line', () => {
    const fetchMock = answerWith(2200)
    useNetWorthStore().addAsset({ kind: AssetKind.PreciousMetals, displayName: 'Sample bar', metal: GOLD })
    useVaultStore().payload!.priceHistory['GC=F'] = [{ date: todayISO(), close: 2100 }]

    wrapper = mount(NetWorthPage, { global: { stubs } })

    // 85,000 + 1.99 troy ounces × 2,100
    expect(wrapper.find('[data-testid="net-worth"]').text()).toBe('$89,179.00')
    const line = wrapper.find('[data-testid="metal-prices"]')
    expect(line.text()).toContain('newest close')
    expect(line.text()).toContain('Refresh metal prices')
    // The price is from today, so the page does not ask on its own.
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reads the prices on demand and prices the Asset again', async () => {
    const fetchMock = answerWith(2200)
    useNetWorthStore().addAsset({ kind: AssetKind.PreciousMetals, displayName: 'Sample bar', metal: GOLD })
    useVaultStore().payload!.priceHistory['GC=F'] = [{ date: todayISO(), close: 2100 }]
    wrapper = mount(NetWorthPage, { global: { stubs } })

    await buttonLabelled(wrapper, 'Refresh metal prices').trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0]![0])).toContain('/api/market/history?symbol=GC%3DF')
    // 85,000 + 1.99 × 2,200
    expect(wrapper.find('[data-testid="net-worth"]').text()).toBe('$89,378.00')
  })

  it('reads the prices when the page opens and none are saved', async () => {
    const fetchMock = answerWith(2200)
    useNetWorthStore().addAsset({ kind: AssetKind.PreciousMetals, displayName: 'Sample bar', metal: GOLD })

    wrapper = mount(NetWorthPage, { global: { stubs } })
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="net-worth"]').text()).toBe('$89,378.00')
  })

  it('shows a notice when the prices cannot be read, and keeps the saved ones', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 429 })),
    )
    useNetWorthStore().addAsset({ kind: AssetKind.PreciousMetals, displayName: 'Sample bar', metal: GOLD })
    useVaultStore().payload!.priceHistory['GC=F'] = [{ date: todayISO(), close: 2100 }]
    wrapper = mount(NetWorthPage, { global: { stubs } })

    await buttonLabelled(wrapper, 'Refresh metal prices').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="metal-prices"] [role="alert"]').text()).toContain('Could not read the Gold price')
    expect(wrapper.find('[data-testid="net-worth"]').text()).toBe('$89,179.00')
  })
})

describe('update balances page: due values', () => {
  let wrapper: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    setActivePinia(createPinia())
    seed()
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
  })

  it('marks each asset whose value is older than its reminder age', () => {
    wrapper = mount(UpdateBalancesPage, { global: { stubs } })

    // House, startup and loan are from 2020. The mortgage is a debt and has no reminder.
    expect(wrapper.findAll('[data-testid="due-badge"]')).toHaveLength(3)
  })

  it('does not mark a value that is new', () => {
    const vault = useVaultStore()
    const house = vault.payload!.assets.find((a) => a.displayName === 'Sample house')!
    useNetWorthStore().saveBalances(todayISO(), [{ itemId: house.id, value: 510000 }])

    wrapper = mount(UpdateBalancesPage, { global: { stubs } })

    expect(wrapper.findAll('[data-testid="due-badge"]')).toHaveLength(2)
  })
})

function isoDaysAgo(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() - days)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

describe('update balances page: save, paste and keys', () => {
  let wrapper: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    setActivePinia(createPinia())
    seed()
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
    vi.restoreAllMocks()
  })

  const field = (w: ReturnType<typeof mount>, name: string) => w.find(`input[aria-label="New value for ${name}"]`)

  it('keeps the values when the file cannot be written, and "Save file again" saves the file without a second copy of the values', async () => {
    const vault = useVaultStore()
    const saveVault = vi.spyOn(vault, 'saveVault').mockRejectedValueOnce(new Error('Permission denied')).mockResolvedValue(undefined)
    wrapper = mount(UpdateBalancesPage, { global: { stubs } })

    await field(wrapper, 'Sample house').setValue('520000')
    await wrapper.find('[data-testid="save-update"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="save-error"]').text()).toContain('Permission denied')
    const copies = () => vault.payload!.valuations.filter((v) => v.value === 520000).length
    expect(copies()).toBe(1)
    expect(wrapper.find('[data-testid="save-update"]').text()).toBe('Save file again')
    expect(wrapper.find('[data-testid="save-update"]').attributes('disabled')).toBeUndefined()

    await wrapper.find('[data-testid="save-update"]').trigger('click')
    await flushPromises()

    expect(saveVault).toHaveBeenCalledTimes(2)
    expect(copies()).toBe(1)
    expect(wrapper.find('[data-testid="save-success"]').text()).toContain('Values saved')
  })

  it('does not save while another save is writing the file', async () => {
    const vault = useVaultStore()
    wrapper = mount(UpdateBalancesPage, { global: { stubs } })
    await field(wrapper, 'Sample house').setValue('520000')

    vault.status = VaultStatus.SAVING
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[data-testid="save-update"]').attributes('disabled')).toBeDefined()
  })

  it('fills the row and the rows below from a pasted column, skips blank lines and shows how far each value is from the last', async () => {
    wrapper = mount(UpdateBalancesPage, { global: { stubs } })

    // Order on screen: house, startup, loan (all old, so first), then the mortgage.
    await field(wrapper, 'Sample house').trigger('paste', { clipboardData: { getData: () => '510000\n\n\n150000' } })
    await flushPromises()

    expect((field(wrapper, 'Sample house').element as HTMLInputElement).value).toBe('510000')
    expect((field(wrapper, 'Sample startup').element as HTMLInputElement).value).toBe('')
    expect((field(wrapper, 'Sample mortgage').element as HTMLInputElement).value).toBe('150000')
    expect(wrapper.find('[data-testid="paste-note"]').text()).toContain('Pasted 2 values from Sample house')
    // The mortgage fell from 300,000 to 150,000: a jump the user should check.
    expect(wrapper.text()).toContain('-50.0% from last')
  })

  it('moves between rows with Enter, Shift+Enter and the arrow keys, and Enter does not save', async () => {
    wrapper = mount(UpdateBalancesPage, { global: { stubs }, attachTo: document.body })
    const vault = useVaultStore()
    const house = field(wrapper, 'Sample house')
    await house.setValue('520000')

    await house.trigger('keydown', { key: 'Enter' })
    expect(document.activeElement).toBe(field(wrapper, 'Sample startup').element)
    await field(wrapper, 'Sample startup').trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement).toBe(field(wrapper, 'Loan to a friend').element)
    await field(wrapper, 'Loan to a friend').trigger('keydown', { key: 'ArrowUp' })
    expect(document.activeElement).toBe(field(wrapper, 'Sample startup').element)
    await field(wrapper, 'Sample startup').trigger('keydown', { key: 'Enter', shiftKey: true })
    expect(document.activeElement).toBe(house.element)
    expect(vault.payload!.valuations).toHaveLength(4)
  })

  it('lists old values first', () => {
    const house = useVaultStore().payload!.assets.find((a) => a.displayName === 'Sample house')!
    useNetWorthStore().saveBalances(todayISO(), [{ itemId: house.id, value: 510000 }])

    wrapper = mount(UpdateBalancesPage, { global: { stubs } })

    const labels = wrapper.findAll('input[aria-label^="New value for"]').map((i) => i.attributes('aria-label'))
    expect(labels.indexOf('New value for Sample startup')).toBeLessThan(labels.indexOf('New value for Sample house'))
  })
})

describe('net worth page: change strip', () => {
  let wrapper: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    setActivePinia(createPinia())
    seed()
    // The house is worth 500,000 (2020), then 520,000 ten days ago: +15,000 at a 75% Share.
    const house = useVaultStore().payload!.assets.find((a) => a.displayName === 'Sample house')!
    useNetWorthStore().saveBalances(isoDaysAgo(10), [{ itemId: house.id, value: 520000 }])
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
  })

  it('shows the change of the last 2 weeks and what moved it, and the tables show the same change', () => {
    wrapper = mount(NetWorthPage, { global: { stubs } })

    const strip = wrapper.find('[data-testid="change-strip"]')
    expect(strip.text()).toContain('$15,000.00')
    expect(strip.text()).toContain('Sample house')
    expect(wrapper.find('[data-testid="item-change"]').text()).toContain('$15,000.00')
  })

  it('a chip changes the range, a chart drag makes a custom range, and Reset goes back', async () => {
    wrapper = mount(NetWorthPage, { global: { stubs } })

    await wrapper.find('[data-testid="change-chip-all"]').trigger('click')
    expect(wrapper.find('[data-testid="change-chip-all"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('[data-testid="change-chip-2w"]').attributes('aria-pressed')).toBe('false')

    const chart = wrapper.findComponent('[data-testid="chart"]') as VueWrapper
    chart.vm.$emit('range-selected', { from: Date.parse(isoDaysAgo(30)), to: Date.parse(isoDaysAgo(0)) })
    await flushPromises()
    expect(wrapper.find('[data-testid="change-chip-custom"]').exists()).toBe(true)

    await wrapper.find('[data-testid="change-reset"]').trigger('click')
    expect(wrapper.find('[data-testid="change-chip-custom"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="change-chip-2w"]').attributes('aria-pressed')).toBe('true')
  })

  it('does not show a Change column for the items under the total', () => {
    wrapper = mount(NetWorthPage, { global: { stubs } })

    const section = wrapper.findAll('section').find((s) => s.text().includes('Under the total'))
    expect(section).toBeDefined()
    expect(section!.find('[data-testid="item-change"]').exists()).toBe(false)
  })
})
