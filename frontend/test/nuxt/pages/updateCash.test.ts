import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import UpdatePage from '~/pages/net-worth/update.vue'
import { useImportStore } from '~/stores/import.store'
import { useNetWorthStore } from '~/stores/netWorth.store'
import { useSyncStore } from '~/stores/sync.store'
import { useUiStore } from '~/stores/ui'
import { useVaultStore } from '~/stores/vault.store'
import { AccountType, AssetKind, ValuationMode } from '~/types/enums'
import { VaultStatus } from '~/types/vault'
import type { Account, CashReading } from '~/types/vault'
import * as importApply from '~/utils/importApply'
import { recalculateDerivedDataFromTransactions } from '~/utils/ledger'
import { addDays, todayISO } from '~/utils/netWorth'
import { generateBalanceHistories } from '~/utils/stockBalances'
import { csvFile, schwab } from '../../helpers/bankFiles'
import { cryptoAccount } from '../../helpers/crypto'
import { deposit, stockAccount, stockPayload } from '../../helpers/stock'

const stubs = {
  NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
  UButton: { props: ['label'], template: '<button>{{ label }}</button>' },
  UInput: {
    props: ['modelValue', 'type'],
    emits: ['update:modelValue'],
    template: '<input :type="type ?? \'text\'" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
  },
  UCheckbox: { template: '<input type="checkbox" />' },
  UIcon: { template: '<span />' },
}

const TODAY = todayISO()
const day = (back: number) => addDays(TODAY, -back)
const LONG_AGO = '2026-03-02'

let wrapper: VueWrapper | undefined

function open(cashReadings: CashReading[] = [], partial: Partial<Account> = {}) {
  setActivePinia(createPinia())
  const vault = useVaultStore()
  const broker = stockAccount('a', { displayName: 'Sample broker', ...(cashReadings.length > 0 ? { cashReadings } : {}), ...partial })
  const payload = stockPayload([deposit(300, LONG_AGO, { accountId: 'a' })], {
    assets: [
      cryptoAccount('w1', 'Sample exchange'),
      broker,
      stockAccount('typed', { displayName: 'Sample typed', valuationMode: ValuationMode.Typed }),
      stockAccount('old', { displayName: 'Sample closed', closedOn: '2026-01-01' }),
      stockAccount('bank', { displayName: 'Sample bank', kind: AssetKind.Cash, type: AccountType.CASH, valuationMode: ValuationMode.Typed }),
    ],
  })
  recalculateDerivedDataFromTransactions(payload)
  generateBalanceHistories(payload)
  vault.payload = payload
  vault.status = VaultStatus.UNLOCKED
  const store = useNetWorthStore()
  store.addAsset({ kind: AssetKind.Property, displayName: 'Sample house', initialValue: 1000, initialDate: '2020-01-01' })
  const saveVault = vi.spyOn(vault, 'saveVault').mockResolvedValue(undefined)
  vi.spyOn(useSyncStore(), 'readNewSymbols').mockResolvedValue(undefined)
  const account = (id = 'a') => vault.payload!.assets.find((asset) => asset.id === id) as Account
  wrapper = mount(UpdatePage, { global: { stubs }, attachTo: document.body })
  return { w: wrapper, vault, store, saveVault, account }
}

const id = (name: string) => `[data-testid="${name}"]`
const bar = (w: VueWrapper) => w.find(id('save-bar-text')).text()
const rows = (w: VueWrapper) => w.findAll(`${id('typed-values')} ${id('update-row')}`)
const row = (w: VueWrapper, name: string) => rows(w).find((r) => r.text().includes(name))!
const field = (w: VueWrapper, name: string) => w.find<HTMLInputElement>(`input[aria-label="New value for ${name}"]`)
const clearButton = (w: VueWrapper, name: string) => row(w, name).find(id('clear-cash'))

async function save(w: VueWrapper): Promise<void> {
  await w.find(id('save-update')).trigger('click')
  await vi.waitFor(() => expect(w.find(`${id('save-success')}, ${id('save-error')}`).exists()).toBe(true))
  await flushPromises()
}

async function dropMarch(): Promise<void> {
  const imports = useImportStore()
  await imports.addFiles([csvFile('march.csv', schwab('03/01/2026,Funds Received,,SAMPLE BANK,,,,$500.00'))])
  imports.pickAccount(imports.files[0]!.id, 'a')
  await flushPromises()
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.restoreAllMocks()
})

describe('the group "Cash in accounts"', () => {
  it('has a row for each open, calculated investment or crypto account, below the typed values', () => {
    const { w } = open()
    expect(rows(w).map((r) => r.find('p').text())).toEqual(['Sample house', 'Sample typed', 'Sample bank', 'Sample broker', 'Sample exchange'])
    expect(w.find(id('cash-group')).text()).toContain('Cash in accounts')
    const order = w.findAll(`${id('typed-values')} tbody tr`).map((tr) => tr.attributes('data-testid'))
    expect(order.indexOf('cash-group')).toBe(3)
  })

  it('shows the cash now and where it comes from', () => {
    const plain = open()
    expect(row(plain.w, 'Sample broker').text()).toMatch(/\$300\.00.*From the records/s)
    expect(clearButton(plain.w, 'Sample broker').exists()).toBe(false)
    plain.w.unmount()

    const { w } = open([{ date: day(2), amount: 2000 }])
    expect(row(w, 'Sample broker').text()).toMatch(/\$2,000\.00.*2 days old/s)
    expect(row(w, 'Sample broker').text()).not.toContain('From the records')
    expect(clearButton(w, 'Sample broker').text()).toBe('Use calculated cash')
  })

  it('says that there is no cash yet for a crypto account, because no record moves it, and for an account with nothing in it', async () => {
    const { w, vault } = open()
    vault.mutatePayload((p) => p.assets.push(stockAccount('new', { displayName: 'Sample new' })))
    await flushPromises()
    for (const name of ['Sample exchange', 'Sample new']) expect(row(w, name).text()).toMatch(/\$0\.00.*No cash yet/s)
  })

  it('says on the row of an account with a Coinbase connection that a Sync replaces the amount', async () => {
    const { w, vault } = open()
    const NOTE = 'A Sync replaces this amount with the USD balance at Coinbase.'
    expect(w.text()).not.toContain(NOTE)
    const connection = { accountId: 'w1', lastSyncedAt: null, startDate: null }
    vault.mutatePayload((p) => {
      p.exchangeConnections = [{ ...connection, id: 'x1', provider: 'etherscan', apiKey: 'k', address: '0x1', chainId: 1, lastBlock: 0 }]
    })
    await flushPromises()
    expect(w.text()).not.toContain(NOTE)
    vault.mutatePayload((p) => {
      p.exchangeConnections = [{ ...connection, id: 'x2', provider: 'coinbase', keyName: 'organizations/o/apiKeys/k', privateKey: 'PEM' }]
    })
    await flushPromises()
    expect(rows(w).filter((r) => r.text().includes(NOTE))).toHaveLength(1)
    expect(row(w, 'Sample exchange').text()).toContain(NOTE)
  })

  it('follows records and readings that a Sync or an edit puts into the open file', async () => {
    const { w, vault, account } = open([{ date: LONG_AGO, amount: 1000 }])
    await clearButton(w, 'Sample broker').trigger('click')
    await field(w, 'Sample exchange').setValue('50')
    expect(row(w, 'Sample broker').text()).toContain('$300.00')
    expect(bar(w)).toContain('-$650.00')

    vault.mutatePayload((payload) => {
      payload.transactions.push(deposit(25, LONG_AGO, { accountId: 'a' }))
      account('w1').cashReadings = [{ date: day(1), amount: 20 }]
      recalculateDerivedDataFromTransactions(payload)
      generateBalanceHistories(payload)
    })
    await flushPromises()
    expect(row(w, 'Sample broker').text()).toContain('$325.00')
    expect(row(w, 'Sample exchange').text()).toContain('$20.00')
    expect(bar(w)).toContain('-$645.00')
  })

  it('has the date of the reading in the text of a phone too', () => {
    const { w } = open([{ date: day(2), amount: 2000 }])
    expect(row(w, 'Sample broker').find('td').text()).toContain(`(${useUiStore().formatDate(day(2))})`)
  })

  it('shows the balance typed for an account with no records, because the amount replaces it', async () => {
    const { w, store, vault } = open()
    vault.mutatePayload((p) => p.assets.push(stockAccount('new', { displayName: 'Sample new', currentBalance: 5000 })))
    await flushPromises()
    expect(row(w, 'Sample new').text()).toMatch(/\$5,000\.00.*Typed before, no records/s)
    const before = store.netWorth
    await field(w, 'Sample new').setValue('+200')
    expect(bar(w)).toContain('(+$200.00)')
    await field(w, 'Sample new').setValue('4000')
    expect(bar(w)).toContain('(-$1,000.00)')
    await save(w)
    expect(store.netWorth).toBe(before - 1000)
  })
})

describe('a typed cash amount', () => {
  it('goes in with the value date, and the bar has its Net worth change', async () => {
    const { w, store, account, saveVault } = open([], { sharePct: 50 })
    expect(store.netWorth).toBe(1150)
    await field(w, 'Sample broker').setValue('2000')
    expect(bar(w)).toContain('1 typed value')
    expect(bar(w)).toMatch(/\$2,000\.00\s*\(\+\$850\.00\)/)
    await save(w)
    expect(account().cashReadings).toEqual([{ date: TODAY, amount: 2000 }])
    expect(account()).toMatchObject({ cashBalance: 2000, currentBalance: 2000 })
    expect(store.netWorth).toBe(2000)
    expect(saveVault).toHaveBeenCalledTimes(1)
    expect(bar(w)).toMatch(/Values saved.*\$2,000\.00\s*\(\+\$850\.00\)/s)
    expect(field(w, 'Sample broker').element.value).toBe('')
  })

  it('takes a change from the cash now, also below 0', async () => {
    const { w, account } = open()
    await field(w, 'Sample broker').setValue('-350')
    expect(row(w, 'Sample broker').text()).toContain('= -$50.00')
    await save(w)
    expect(account().cashBalance).toBe(-50)
  })

  it('changes nothing today when a newer reading exists, and the bar says 0', async () => {
    const { w, store, account } = open([{ date: day(2), amount: 2000 }])
    await w.find('input[type="date"]').setValue(day(9))
    await field(w, 'Sample broker').setValue('700')
    expect(bar(w)).toMatch(/Net worth now \$3,000\.00.*after \$3,000\.00\s*\(\$0\.00\)/s)
    await save(w)
    expect(account().cashReadings).toEqual([
      { date: day(9), amount: 700 },
      { date: day(2), amount: 2000 },
    ])
    expect(account()).toMatchObject({ cashBalance: 2000, currentBalance: 2000 })
    expect(store.netWorth).toBe(3000)
    expect(bar(w)).toMatch(/\$3,000\.00\s*\(\$0\.00\)/)
  })

  it('counts the records after a past value date', async () => {
    const { w, vault, store } = open()
    vault.mutatePayload((p) => {
      p.transactions.push(deposit(50, day(3), { accountId: 'a' }))
      recalculateDerivedDataFromTransactions(p)
      generateBalanceHistories(p)
    })
    await w.find('input[type="date"]').setValue(day(9))
    await field(w, 'Sample broker').setValue('1000')
    expect(bar(w)).toMatch(/after \$2,050\.00\s*\(\+\$700\.00\)/)
    await save(w)
    expect(store.netWorth).toBe(2050)
  })

  it('has its error on its own row, and stops the save', async () => {
    const { w } = open()
    await field(w, 'Sample broker').setValue('abc')
    expect(row(w, 'Sample broker').text()).toContain('Type a number')
    expect(bar(w)).toContain('1 typed value has a red note.')
    expect(w.find(id('save-update')).attributes('disabled')).toBeDefined()
  })
})

describe('"Use calculated cash"', () => {
  it('shows what the save will do, and Undo takes it back', async () => {
    const { w, account } = open([{ date: day(2), amount: 2000 }])
    await clearButton(w, 'Sample broker').trigger('click')
    expect(row(w, 'Sample broker').text()).toContain('= $300.00')
    expect(bar(w)).toMatch(/1 account back to calculated cash.*\$1,300\.00\s*\(-\$1,700\.00\)/s)
    expect(clearButton(w, 'Sample broker').text()).toBe('Undo')
    expect(account().cashBalance).toBe(2000)

    await clearButton(w, 'Sample broker').trigger('click')
    expect(row(w, 'Sample broker').text()).not.toContain('= $300.00')
    expect(bar(w)).toContain('Drop a bank file')
    expect(w.find(id('save-update')).attributes('disabled')).toBeDefined()
  })

  it('removes the readings in the save', async () => {
    const { w, store, account } = open([{ date: day(2), amount: 2000 }])
    await clearButton(w, 'Sample broker').trigger('click')
    await save(w)
    expect(account()).not.toHaveProperty('cashReadings')
    expect(account()).toMatchObject({ cashBalance: 300, currentBalance: 300 })
    expect(store.netWorth).toBe(1300)
    expect(clearButton(w, 'Sample broker').exists()).toBe(false)
  })

  it('gives way to an amount typed or pasted after it, and takes the place of one typed before it', async () => {
    const { w, account } = open([{ date: day(2), amount: 2000 }])
    await field(w, 'Sample broker').setValue('700')
    await clearButton(w, 'Sample broker').trigger('click')
    expect(field(w, 'Sample broker').element.value).toBe('')
    expect(bar(w)).not.toContain('typed value')
    await field(w, 'Sample broker').setValue('800')
    expect(bar(w)).not.toContain('back to calculated cash')
    await save(w)
    expect(account().cashReadings).toEqual([
      { date: day(2), amount: 2000 },
      { date: TODAY, amount: 800 },
    ])
  })

  it('does not come back when the user types an amount and deletes it again', async () => {
    const { w } = open([{ date: day(2), amount: 2000 }])
    await clearButton(w, 'Sample broker').trigger('click')
    await field(w, 'Sample broker').setValue('800')
    expect(clearButton(w, 'Sample broker').text()).toBe('Use calculated cash')
    await field(w, 'Sample broker').setValue('')
    expect(bar(w)).toContain('Drop a bank file')
  })
})

describe('one save for all of it', () => {
  it('puts a bank file, a typed value, a cash amount and a clear in with one calculation and one save', async () => {
    const { w, vault, store, account, saveVault } = open([{ date: day(2), amount: 2000 }])
    const applied = vi.spyOn(importApply, 'applyImport')
    const cashOnly = vi.spyOn(store, 'saveCash')
    await dropMarch()
    await field(w, 'Sample house').setValue('1100')
    await field(w, 'Sample exchange').setValue('40')
    await clearButton(w, 'Sample broker').trigger('click')
    expect(bar(w)).toContain('1 file, 2 typed values and 1 account back to calculated cash')
    await save(w)
    expect(applied).toHaveBeenCalledTimes(1)
    expect(cashOnly).not.toHaveBeenCalled()
    expect(saveVault).toHaveBeenCalledTimes(1)
    expect(vault.payload!.transactions).toHaveLength(2)
    expect(account()).toMatchObject({ cashBalance: 800, currentBalance: 800 })
    expect(account('w1')).toMatchObject({ cashBalance: 40, currentBalance: 40 })
    expect(store.netWorth).toBe(1940)
    expect(w.findAll(id('result-balance')).map((r) => r.text())).toEqual([
      expect.stringMatching(/Sample exchange\s*\$0\.00 → \$40\.00/),
      expect.stringMatching(/Sample broker\s*\$2,000\.00 → \$800\.00/),
    ])
  })

  it('changes nothing when the cash cannot be saved', async () => {
    const { w, vault, store, saveVault } = open()
    vi.spyOn(store, 'checkCash').mockImplementation(() => {
      throw new Error('Not this amount')
    })
    await dropMarch()
    await field(w, 'Sample house').setValue('1100')
    await field(w, 'Sample broker').setValue('40')
    const before = JSON.stringify(vault.payload)
    await save(w)
    expect(w.find(id('save-error')).text()).toContain('Not this amount')
    expect(JSON.stringify(vault.payload)).toBe(before)
    expect(saveVault).not.toHaveBeenCalled()
    expect(field(w, 'Sample broker').element.value).toBe('40')
  })

  it('keeps a file that cannot go in on the list when only cash is saved', async () => {
    const { w } = open()
    await useImportStore().addFiles([csvFile('contacts.csv', 'Name,Phone\nSample,1')])
    await field(w, 'Sample broker').setValue('40')
    await save(w)
    expect(useImportStore().files).toHaveLength(1)
    expect(w.find(id('import-result')).exists()).toBe(false)
  })
})

describe('keys and paste', () => {
  it('goes from the last typed value to the first cash row and back, and from the last row to Save', async () => {
    const { w } = open()
    const focused = () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.id
    field(w, 'Sample bank').element.focus()
    await field(w, 'Sample bank').trigger('keydown', { key: 'Enter' })
    expect(focused()).toBe('New value for Sample broker')
    await field(w, 'Sample broker').trigger('keydown', { key: 'ArrowUp' })
    expect(focused()).toBe('New value for Sample bank')
    await field(w, 'Sample bank').trigger('keydown', { key: 'ArrowDown' })
    await field(w, 'Sample broker').trigger('keydown', { key: 'Enter' })
    expect(focused()).toBe('New value for Sample exchange')
    await field(w, 'Sample exchange').setValue('5')
    await field(w, 'Sample exchange').trigger('keydown', { key: 'Enter' })
    expect(document.activeElement?.id).toBe('update-save-button')
  })

  it('fills rows of both groups with one paste, and marks a jump', async () => {
    const { w } = open([{ date: day(2), amount: 2000 }])
    await clearButton(w, 'Sample broker').trigger('click')
    const paste = new Event('paste', { bubbles: true, cancelable: true })
    Object.assign(paste, { clipboardData: { getData: () => '1100\n2100\n40\n7' } })
    field(w, 'Sample bank').element.dispatchEvent(paste)
    await flushPromises()
    expect(['Sample bank', 'Sample broker', 'Sample exchange'].map((name) => field(w, name).element.value)).toEqual(['1100', '2100', '40'])
    expect(row(w, 'Sample broker').text()).toContain('= $2,100.00 (+5.0% from last)')
    expect(w.find(id('paste-note')).text()).toMatch(/Pasted 3 values.*1 did not fit/s)
    expect(bar(w)).toContain('3 typed values')
    expect(bar(w)).not.toContain('calculated cash')
  })
})
