import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import IncomePage from '~/pages/income.vue'
import { useDataStore } from '~/stores/data.store'
import { useVaultStore } from '~/stores/vault.store'
import { TransactionType } from '~/types/enums'
import { VaultStatus } from '~/types/vault'
import type { IncomeRecord } from '~/types/vault'
import { stockAccount, stockPayload } from '../../helpers/stock'

const YEAR = new Date().getFullYear()

function income(year: number, amount: number, incomeType: IncomeRecord['incomeType'] = TransactionType.Dividend, partial: Partial<IncomeRecord> = {}) {
  const id = `inc-${year}-${incomeType}-${amount}`
  return { id, accountId: 'acc1', transactionId: `tx-${id}`, date: `${year}-02-10`, symbol: 'ABCD', incomeType, amount, taxYear: year, ...partial }
}

function mountPage(dividends: IncomeRecord[]) {
  const vault = useVaultStore()
  vault.payload = stockPayload([], { assets: [stockAccount('acc1'), stockAccount('acc2')], dividends })
  vault.status = VaultStatus.UNLOCKED

  return mount(IncomePage, {
    global: {
      stubs: {
        NuxtLink: { template: '<a><slot /></a>' },
        UButton: { props: ['label'], template: '<button>{{ label }}</button>' },
        USelect: {
          name: 'USelect',
          props: ['modelValue', 'items'],
          emits: ['update:modelValue'],
          template: '<select><option v-for="item in items" :key="item.value" :value="item.value">{{ item.label }}</option></select>',
        },
        USelectMenu: {
          name: 'USelectMenu',
          props: ['modelValue', 'items'],
          emits: ['update:modelValue'],
          template: '<select><option v-for="item in items" :key="item.value" :value="item.value">{{ item.label }}</option></select>',
        },
        USwitch: { props: ['modelValue', 'label'], template: '<label>{{ label }}</label>' },
      },
    },
  })
}

type Page = ReturnType<typeof mountPage>

const text = (page: Page, id: string) => page.get(`[data-testid="${id}"]`).text()
const yearRows = (page: Page) => page.findAll('[data-testid="income-years"] tbody tr').map((row) => row.findAll('td').map((cell) => cell.text()))
const yearMenu = (page: Page) => page.findAllComponents({ name: 'USelect' })[0]!

describe('income page', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('shows 4 cards, and the total is the sum of the other 3', () => {
    const page = mountPage([income(YEAR, 25), income(YEAR, 10, TransactionType.Interest), income(YEAR, 5, TransactionType.Staking)])

    expect(text(page, 'income-total')).toContain('$40.00')
    expect(text(page, 'income-dividends')).toContain('$25.00')
    expect(text(page, 'income-interest')).toContain('$10.00')
    expect(text(page, 'income-crypto')).toContain('$5.00')
  })

  it('counts crypto rewards in the months, the years and the securities', () => {
    const page = mountPage([income(YEAR, 25), income(YEAR, 5, TransactionType.Staking, { symbol: 'ETH' })])

    expect(text(page, 'income-month-2')).toContain('Crypto rewards$5.00')
    expect(text(page, 'income-month-2')).toContain('Total$30.00')
    expect(yearRows(page)).toEqual([[String(YEAR), '$25.00', '$0.00', '$5.00', '$30.00']])
    expect(text(page, 'income-securities')).toContain('ETH$5.00$0.00$0.00$0.00$5.00')
  })

  it('lists every year with income in the menu and in the year table, newest first', () => {
    const page = mountPage([income(YEAR - 5, 1), income(YEAR, 3), income(YEAR - 2, 2)])
    const years = [YEAR, YEAR - 2, YEAR - 5].map(String)

    expect(yearMenu(page).props('items')).toEqual(years.map((year) => ({ label: year, value: Number(year) })))
    expect(yearRows(page).map((row) => row[0])).toEqual(years)
  })

  it('changes the year of this page only', async () => {
    const page = mountPage([income(YEAR, 3), income(YEAR - 2, 200)])

    await yearMenu(page).vm.$emit('update:modelValue', YEAR - 2)

    expect(text(page, 'income-total')).toContain(`(${YEAR - 2})`)
    expect(text(page, 'income-total')).toContain('$200.00')
    expect(text(page, 'income-month-2')).toContain('$200.00')
    expect(useDataStore().selectedTaxYear).toBe(YEAR)
  })

  it('shows the newest year with income when this year has none', () => {
    const page = mountPage([income(YEAR - 2, 200), income(YEAR - 3, 100)])

    expect(yearMenu(page).props('modelValue')).toBe(YEAR - 2)
    expect(text(page, 'income-total')).toContain('$200.00')
  })

  it('lists the years of the chosen account', async () => {
    const page = mountPage([income(YEAR, 3), income(YEAR - 1, 7, TransactionType.Dividend, { accountId: 'acc2' })])

    await page.findComponent({ name: 'AccountFilter' }).vm.$emit('update:selected', 'acc2')

    expect(yearRows(page).map((row) => row[0])).toEqual([String(YEAR - 1)])
    expect(text(page, 'income-total')).toContain('$7.00')
  })

  it('shows this year and a note when there is no income at all', () => {
    const page = mountPage([])

    expect(yearMenu(page).props('modelValue')).toBe(YEAR)
    expect(page.text()).toContain('No income records for this selection.')
  })
})
