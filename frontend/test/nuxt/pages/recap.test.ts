import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import RecapChart from '~/components/recap/RecapChart.vue'
import RecapImage from '~/components/recap/RecapImage.vue'
import RecapPage from '~/pages/recap.vue'
import { useVaultStore } from '~/stores/vault.store'
import { AssetKind, ValuationMode } from '~/types/enums'
import { VaultStatus } from '~/types/vault'
import type { VaultPayload } from '~/types/vault'
import { buildRecap } from '~/utils/recap'
import { account, otherAsset, valuation } from '../../helpers/allocation'
import { cryptoPayload } from '../../helpers/crypto'

vi.mock('@vueuse/core', async (original) => ({
  ...(await original<typeof import('@vueuse/core')>()),
  useElementSize: () => ({ width: ref(480), height: ref(0) }),
}))

const PRIVATE = /ZQ[A-Z]+|7654321|8765432|1357924|7,654|8,765|1,357|918273645|\$/

function sample(): VaultPayload {
  return cryptoPayload({
    owners: [{ id: 'ZQOWNERID', name: 'ZQOWNER' }],
    assets: [
      account({
        id: 'ZQACCOUNTID',
        displayName: 'ZQACCOUNT',
        ownerId: 'ZQOWNERID',
        institution: 'ZQBANK',
        accountNumber: '918273645',
        notes: 'ZQNOTE',
        valuationMode: ValuationMode.Typed,
      }),
      otherAsset({ id: 'ZQHOUSEID', displayName: 'ZQHOUSE', ownerId: 'ZQOWNERID', kind: AssetKind.Property }),
    ],
    debts: [
      {
        id: 'ZQDEBTID',
        displayName: 'ZQDEBT',
        ownerId: 'ZQOWNERID',
        sharePct: 100,
        linkedAssetId: 'ZQHOUSEID',
        interestRatePct: null,
        closedOn: null,
        notes: 'ZQNOTE',
      },
    ],
    valuations: [
      valuation('ZQACCOUNTID', 7_654_321, '2024-12-31'),
      valuation('ZQHOUSEID', 8_765_432, '2025-03-01'),
      valuation('ZQDEBTID', 1_357_924, '2025-03-01'),
      valuation('ZQACCOUNTID', 5_000_000, '2026-02-01'),
    ],
  })
}

const stubs = {
  UButton: { props: ['label', 'disabled'], template: '<button :disabled="disabled">{{ label }}</button>' },
  USelect: {
    name: 'USelect',
    props: ['modelValue', 'items'],
    emits: ['update:modelValue'],
    template: '<select><option v-for="item in items" :key="item.value">{{ item.label }}</option></select>',
  },
}

function mountPage(payload: VaultPayload | null = sample()) {
  const vault = useVaultStore()
  vault.payload = payload
  vault.status = payload ? VaultStatus.UNLOCKED : VaultStatus.LOCKED
  return mount(RecapPage, { global: { stubs } })
}

type Page = ReturnType<typeof mountPage>
const titles = (page: Page) => page.findAll('h3').map((title) => title.text())
const picker = (page: Page) => page.getComponent({ name: 'USelect' })

describe('recap page', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers({ now: new Date(2026, 11, 30, 12), toFake: ['Date'] })
  })
  afterEach(() => vi.useRealTimers())

  it('starts at the current year, and has the year, the growth and the 3 charts in their order', () => {
    const page = mountPage()
    expect(picker(page).props('modelValue')).toBe(2026)
    expect(picker(page).props('items')).toEqual([
      { label: '2026', value: 2026 },
      { label: '2025', value: 2025 },
    ])
    expect(page.get('h2').text()).toBe('2026')
    expect(page.get('[data-testid="recap-growth"]').text()).toBe('Net worth growth −18%')
    expect(titles(page)).toEqual(['Net worth by year, and the change from the year before', 'During 2026, since January 1', 'What I own, on December 30, 2026'])
  })

  it('shows the chosen year, bright among the others', async () => {
    const page = mountPage()
    const opacity = (year: number) => page.get(`[data-year="${year}"] path`).attributes('opacity')
    expect(Number(opacity(2026))).toBe(1)
    expect(Number(opacity(2025))).toBeLessThan(1)
    await picker(page).vm.$emit('update:modelValue', 2025)
    expect(page.get('h2').text()).toBe('2025')
    expect(titles(page).at(-1)).toBe('What I own, at the end of 2025')
    expect(Number(opacity(2025))).toBe(1)
    expect(page.find('[data-year="2026"]').exists()).toBe(false)
  })

  it('has the charts as text for a screen reader', () => {
    const lists = mountPage()
      .findAll('ul.sr-only')
      .map((list) => list.findAll('li').map((item) => item.text()))
    expect(lists[0]).toEqual(['2025: +97% against 2024, Net worth at 100% of the tallest bar', '2026: −18% against 2025, Net worth at 82% of the tallest bar'])
    expect(lists[1]).toHaveLength(12)
    expect(lists[2]).toEqual(['Real estate: 60%', 'Not classified: 40%'])
  })

  it('reads each chart with the arrow keys, and holds no amount and no name in any place', async () => {
    const page = mountPage()
    for (const year of [2026, 2025]) {
      await picker(page).vm.$emit('update:modelValue', year)
      expect(page.html()).not.toMatch(PRIVATE)
      for (const chart of page.findAllComponents(RecapChart)) {
        const plot = chart.get('[role="group"]')
        const read = new Set<string>()
        for (let i = 0; i < 60; i++) {
          await plot.trigger('keydown', { key: 'ArrowRight' })
          expect(chart.get('[data-testid="recap-box"]').text()).toMatch(/%|No percentage/)
          expect(page.html()).not.toMatch(PRIVATE)
          read.add(chart.get('[data-testid="recap-box"]').text())
        }
        expect(read.size).toBeGreaterThanOrEqual(plot.findAll('[data-testid="recap-bar"]').length || 2)
        await plot.trigger('keydown', { key: 'Escape' })
        expect(chart.find('[data-testid="recap-box"]').exists()).toBe(false)
      }
    }
  })

  it('draws images with no amount and no name', () => {
    const recap = buildRecap(sample(), 2026, '2026-12-30')
    for (const part of ['all', 'worth', 'year', 'owned'] as const) {
      const html = mount(RecapImage, { props: { recap, part } }).html()
      expect(html).toContain('%')
      expect(html).not.toMatch(PRIVATE)
    }
  })

  it('shows a dash and no line for a file with no data', () => {
    const page = mountPage(cryptoPayload({ assets: [] }))
    expect(page.get('[data-testid="recap-growth"]').text()).toBe('Net worth growth —')
    expect(page.text()).toContain('No percentage for this year')
    expect(page.text()).toContain('Nothing to show for this year')
    expect(page.html()).not.toMatch(/NaN|Infinity/)
  })

  it('follows an edit of the open file, a lock and another file', async () => {
    const page = mountPage()
    const vault = useVaultStore()
    const growth = () => page.text().match(/[-+−]?[\d,]+%/)![0]
    const before = growth()

    vault.mutatePayload((payload) => payload.valuations.push(valuation('ZQACCOUNTID', 9_000_000, '2026-12-01')))
    await nextTick()
    const edited = growth()
    expect(edited).not.toBe(before)

    vault.mutatePayload((payload) => payload.valuations.push(valuation('ZQACCOUNTID', 1_000_000, '2021-12-31')))
    await nextTick()
    expect(picker(page).props('items')).toHaveLength(5)

    vault.lockVault()
    await nextTick()
    expect(page.findAll('h3')).toHaveLength(0)

    vault.payload = sample()
    vault.status = VaultStatus.UNLOCKED
    await nextTick()
    expect(growth()).toBe(before)
    expect(picker(page).props('items')).toHaveLength(2)
  })

  it('asks to unlock a locked file', () => {
    expect(mountPage(null).text()).toContain('Unlock your vault to see your recap.')
  })
})
