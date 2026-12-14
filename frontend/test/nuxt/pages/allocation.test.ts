import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AllocationPage from '~/pages/allocation.vue'
import { useVaultStore } from '~/stores/vault.store'
import { AccountType, AllocationClass, AssetKind, AssetType, Bank, ValuationMode } from '~/types/enums'
import { VaultStatus } from '~/types/vault'
import { account, otherAsset, position, profile, profiles, valuation } from '../../helpers/allocation'
import { cryptoPayload } from '../../helpers/crypto'

type WorkerGlobal = typeof globalThis & { __FOLIO_WORKER_URL__?: string }

const stubs = {
  NuxtLink: { template: '<a><slot /></a>' },
  UButton: {
    props: ['label'],
    template: '<button>{{ label }}</button>',
  },
  ApexDonutChart: { props: ['data'], template: '<div data-testid="donut" :data-count="data.length" />' },
  UPopover: { template: '<div><slot /><slot name="content" /></div>' },
}

const SPXX = profile({
  symbol: 'SPXX',
  name: 'Sample US Index',
  category: 'Large Blend',
  mix: { stock: 1, bond: 0, cash: 0, other: 0 },
  sectors: { technology: 0.5, healthcare: 0.5 },
})

/** Counted total 2,000: 1,000 brokerage, 500 Roth, 500 (half of a 1,000 house). */
function seed(withData: boolean): void {
  const vault = useVaultStore()
  vault.payload = cryptoPayload({
    assets: [
      account({ id: 'brk', displayName: 'Sample brokerage', bank: Bank.SCHWAB, currentBalance: 1000 }),
      account({ id: 'roth', displayName: 'Sample Roth', bank: Bank.SCHWAB, type: AccountType.ROTH, currentBalance: 500 }),
      otherAsset({ id: 'home', displayName: 'Sample house', kind: AssetKind.Property, sharePct: 50 }),
    ],
    valuations: [valuation('home', 1000, '2020-01-01')],
    positions: [position('brk', 'SPXX', 600), position('brk', 'Sample HSA Fund', 300, AssetType.MutualFund), position('roth', 'SPXX', 500)],
    fundData: withData ? profiles([{ ...SPXX, fetchedAt: '2026-11-15T10:00:00.000Z' }]) : {},
  })
  vault.status = VaultStatus.UNLOCKED
}

function fakeFetch(): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const symbols = (new URL(String(input)).searchParams.get('symbols') ?? '').split(',')
    const found = symbols.includes('SPXX') ? { SPXX } : {}
    return new Response(JSON.stringify({ profiles: found, notFound: [], failed: {} }), { status: 200 })
  }) as typeof fetch
}

describe('allocation page', () => {
  let wrapper: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    setActivePinia(createPinia())
    ;(globalThis as WorkerGlobal).__FOLIO_WORKER_URL__ = 'https://worker.example'
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
    vi.unstubAllGlobals()
    delete (globalThis as WorkerGlobal).__FOLIO_WORKER_URL__
  })

  it('shows an unlock prompt when the vault is locked', () => {
    const vault = useVaultStore()
    vault.payload = cryptoPayload()
    vault.status = VaultStatus.LOCKED

    wrapper = mount(AllocationPage, { global: { stubs } })

    expect(wrapper.text()).toContain('Unlock your vault to see your allocation.')
  })

  it('shows the total, each breakdown and the data date', () => {
    seed(true)

    wrapper = mount(AllocationPage, { global: { stubs } })

    expect(wrapper.find('[data-testid="allocation-total"]').text()).toBe('$2,000.00')
    const classText = wrapper.find('[data-testid="class-card"]').text()
    expect(classText).toContain('US stocks')
    expect(classText).toContain('$1,100.00')
    expect(classText).toContain('Real estate')
    expect(classText).toContain('Not classified')
    expect(wrapper.find('[data-testid="tax-card"]').text()).toContain('Tax-free (Roth)')
    expect(wrapper.find('[data-testid="liquidity-card"]').text()).toContain('Locked until age 59½')
    expect(wrapper.find('[data-testid="region-card"]').text()).toContain('US')
    expect(wrapper.find('[data-testid="size-card"]').text()).toContain('Large')
    expect(wrapper.find('[data-testid="sector-card"]').text()).toContain('Technology')
    expect(wrapper.find('[data-testid="owner-card"]').text()).toContain('Me')
    expect(wrapper.find('[data-testid="held-card"]').text()).toContain('Schwab')
    expect(wrapper.find('[data-testid="held-card"]').text()).toContain('Held directly')
    expect(wrapper.find('[data-testid="fund-data-line"]').text()).toContain('Fund data as of')
  })

  it('tells the user to read fund data when there is none, and lists the holdings with no class', () => {
    seed(false)

    wrapper = mount(AllocationPage, { global: { stubs } })

    expect(wrapper.find('[data-testid="fund-data-line"]').text()).toContain('Refresh fund data')
    const needs = wrapper.find('[data-testid="needs-class"]')
    expect(needs.exists()).toBe(true)
    expect(needs.text()).toContain('SPXX')
    expect(needs.text()).toContain('SAMPLE HSA FUND')
  })

  it('explains the value of a typed account that has no positions, without an empty list', () => {
    const vault = useVaultStore()
    vault.payload = cryptoPayload({
      assets: [account({ id: 'typed', displayName: 'Sample typed account', valuationMode: ValuationMode.Typed })],
      valuations: [valuation('typed', 400, '2020-01-01')],
    })
    vault.status = VaultStatus.UNLOCKED

    wrapper = mount(AllocationPage, { global: { stubs } })

    const needs = wrapper.find('[data-testid="needs-class"]')
    expect(needs.text()).toContain('$400.00 has no class yet.')
    expect(needs.text()).toContain('no positions')
    expect(needs.text()).not.toContain('edit these holdings')
  })

  it('shows only investable assets when the filter is on', async () => {
    seed(true)
    wrapper = mount(AllocationPage, { global: { stubs } })

    await wrapper.find('[data-testid="filter-investable"]').trigger('click')

    expect(wrapper.find('[data-testid="allocation-total"]').text()).toBe('$1,500.00')
    expect(wrapper.find('[data-testid="class-card"]').text()).not.toContain('Real estate')

    await wrapper.find('[data-testid="filter-all"]').trigger('click')
    expect(wrapper.find('[data-testid="allocation-total"]').text()).toBe('$2,000.00')
  })

  it('reads fund data when the button is pressed', async () => {
    seed(false)
    vi.stubGlobal('fetch', fakeFetch())
    wrapper = mount(AllocationPage, { global: { stubs } })

    await wrapper.find('[data-testid="refresh-fund-data"]').trigger('click')
    await flushPromises()

    const vault = useVaultStore()
    expect(Object.keys(vault.payload!.fundData)).toEqual(['SPXX'])
    expect(wrapper.find('[data-testid="fund-data-line"]').text()).toContain('Fund data as of')
    expect(wrapper.find('[data-testid="class-card"]').text()).toContain('$1,100.00')
  })

  it('lists each holding once and lets the user set one by hand', async () => {
    seed(true)
    wrapper = mount(AllocationPage, { global: { stubs } })

    const rows = wrapper.findAll('[data-testid="fund-row"]')
    expect(rows.map((r) => r.find('p').text())).toEqual(['SPXX', 'SAMPLE HSA FUND'])
    expect(rows[1]!.text()).toContain('No data')

    await wrapper.find('[data-testid="fund-edit-SAMPLE HSA FUND"]').trigger('click')
    await wrapper.find('[data-testid="fund-kind"]').setValue('bonds')
    await wrapper.find('[data-testid="fund-editor"]').trigger('submit')

    const vault = useVaultStore()
    expect(vault.payload!.fundOverrides).toEqual({ 'SAMPLE HSA FUND': { assetClass: 'bonds' } })
    expect(wrapper.find('[data-testid="fund-editor"]').exists()).toBe(false)
    const classText = wrapper.find('[data-testid="class-card"]').text()
    expect(classText).toContain('Bonds')
    expect(classText).not.toContain('Not classified')
    expect(wrapper.find('[data-testid="needs-class"]').exists()).toBe(false)
  })

  it('saves a mix for a holding and shows an error for a bad number', async () => {
    seed(true)
    wrapper = mount(AllocationPage, { global: { stubs } })

    await wrapper.find('[data-testid="fund-edit-SAMPLE HSA FUND"]').trigger('click')
    await wrapper.find('[data-testid="fund-kind"]').setValue('mix')
    await wrapper.find('[data-testid="fund-mix-stock"]').setValue('abc')
    await wrapper.find('[data-testid="fund-editor"]').trigger('submit')
    expect(wrapper.find('[role="alert"]').text()).toContain('number')

    await wrapper.find('[data-testid="fund-mix-stock"]').setValue('60')
    await wrapper.find('[data-testid="fund-mix-bond"]').setValue('40')
    await wrapper.find('[data-testid="fund-region"]').setValue('us')
    await wrapper.find('[data-testid="fund-editor"]').trigger('submit')

    const vault = useVaultStore()
    expect(vault.payload!.fundOverrides['SAMPLE HSA FUND']).toEqual({ mix: { stock: 0.6, bond: 0.4, cash: 0 }, region: 'us' })
  })

  it('clears the changes of a holding', async () => {
    seed(true)
    const vault = useVaultStore()
    vault.payload!.fundOverrides['SAMPLE HSA FUND'] = { assetClass: AllocationClass.Cash }
    wrapper = mount(AllocationPage, { global: { stubs } })

    await wrapper.find('[data-testid="fund-edit-SAMPLE HSA FUND"]').trigger('click')
    const clear = wrapper.findAll('button').find((b) => b.text() === 'Clear my changes')!
    await clear.trigger('click')

    expect(vault.payload!.fundOverrides).toEqual({})
  })
})
