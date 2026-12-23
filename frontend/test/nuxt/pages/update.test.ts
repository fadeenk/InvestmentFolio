import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import UpdatePage from '~/pages/net-worth/update.vue'
import { useImportStore } from '~/stores/import.store'
import { useNetWorthStore } from '~/stores/netWorth.store'
import { useSyncStore } from '~/stores/sync.store'
import { useVaultStore } from '~/stores/vault.store'
import { AccountType, AssetKind, Bank } from '~/types/enums'
import { VaultStatus } from '~/types/vault'
import type { VaultPayload } from '~/types/vault'
import { accountsOf } from '~/utils/accounts'
import * as importApply from '~/utils/importApply'
import { FUND, csvFile, optum, optumBuy, schwab, vestwell } from '../../helpers/bankFiles'
import { deposit, stockAccount, stockPayload } from '../../helpers/stock'

const stubs = {
  NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
  UButton: { props: ['label'], template: '<button>{{ label }}</button>' },
  UInput: {
    props: ['modelValue', 'type', 'placeholder'],
    emits: ['update:modelValue'],
    template: '<input :type="type ?? \'text\'" :placeholder="placeholder" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
  },
  UCheckbox: {
    props: ['modelValue', 'label'],
    emits: ['update:modelValue'],
    template: '<input type="checkbox" :aria-label="label" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)" />',
  },
  UIcon: { template: '<span />' },
}

const CASH = '03/01/2026,Funds Received,,SAMPLE BANK,,,,$500.00'
const BUY = '03/02/2026,Buy,ABCD,SAMPLE COMPANY,5,$10.00,,-$50.00'

let wrapper: VueWrapper | undefined

/** One Schwab account, one HSA and a house with a typed value of $500,000. */
function open(schwabAccounts = ['a']) {
  setActivePinia(createPinia())
  const vault = useVaultStore()
  vault.payload = stockPayload([], {
    assets: [
      ...schwabAccounts.map((id) => stockAccount(id, { displayName: `Sample ${id}` })),
      stockAccount('hsa', { displayName: 'Sample HSA', bank: Bank.OPTUM }),
    ],
  })
  vault.status = VaultStatus.UNLOCKED
  const store = useNetWorthStore()
  store.addAsset({ kind: AssetKind.Property, displayName: 'Sample house', initialValue: 500000, initialDate: '2020-01-01' })
  vault.isDirty = false
  const saveVault = vi.spyOn(vault, 'saveVault').mockResolvedValue(undefined)
  const readNewSymbols = vi.spyOn(useSyncStore(), 'readNewSymbols').mockResolvedValue(undefined)
  return { vault, store, imports: useImportStore(), saveVault, readNewSymbols }
}

function show(): VueWrapper {
  wrapper = mount(UpdatePage, { global: { stubs }, attachTo: document.body })
  return wrapper
}

const id = (name: string) => `[data-testid="${name}"]`
const bar = (w: VueWrapper) => w.find(id('save-bar-text')).text()
const button = (w: VueWrapper) => w.find(id('save-update'))
const field = (w: VueWrapper, name: string) => w.find(`input[aria-label="New value for ${name}"]`)
const press = (w: VueWrapper, label: string) =>
  w
    .findAll('button')
    .find((b) => b.text() === label)!
    .trigger('click')

async function drop(...files: File[]): Promise<void> {
  await useImportStore().addFiles(files)
  await flushPromises()
}

async function save(w: VueWrapper): Promise<void> {
  await button(w).trigger('click')
  await vi.waitFor(() => expect(w.find(`${id('save-success')}, ${id('save-error')}`).exists()).toBe(true))
  await flushPromises()
}

beforeEach(() => {
  vi.stubGlobal('innerWidth', 1280)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('the Update page', () => {
  it('has the 3 sections and one Save button', () => {
    open()
    const w = show()
    expect(w.findAll('h3').map((h) => h.text().split(/\s{2,}| Schwab/)[0])).toEqual(['Updates itself', 'From a bank file', 'Type these'])
    expect(w.findAll(id('save-update'))).toHaveLength(1)
    expect(button(w).attributes('disabled')).toBeDefined()
  })

  it('shows the age of the last record of each account that a file can fill', () => {
    const { vault } = open()
    vault.mutatePayload((p) => p.transactions.push(deposit(500, '2026-03-01', { accountId: 'a' })))
    const w = show()
    const rows = w.findAll(`${id('import-accounts')} li`).map((row) => row.text())
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatch(/Sample a.*Last record .*days? old/s)
    expect(rows[1]).toMatch(/Sample HSA.*No records yet/s)
  })
})

describe('one Save', () => {
  it('adds the files and the typed values with one calculation and one save', async () => {
    const { vault, store, saveVault, readNewSymbols } = open()
    const applied = vi.spyOn(importApply, 'applyImport')
    const w = show()
    await drop(csvFile('march.csv', schwab(CASH)), csvFile('april.csv', schwab(CASH, BUY)))
    await field(w, 'Sample house').setValue('520000')

    expect(w.findAll(id('file-row')).map((row) => row.find(id('file-counts')).text())).toEqual([
      '1 new record',
      expect.stringMatching(/1 new record\s*1 in another file here/),
    ])
    expect(bar(w)).toContain('2 files and 1 typed value')
    // The number is the typed value only, and the bar says so.
    expect(bar(w)).toMatch(/after the typed value.*\$520,000\.00.*\+\$20,000\.00/s)
    expect(bar(w)).toContain('The files change it too')
    expect(vault.isDirty).toBe(false)

    await save(w)

    expect(applied).toHaveBeenCalledTimes(1)
    expect(saveVault).toHaveBeenCalledTimes(1)
    expect(vault.payload!.transactions).toHaveLength(2)
    expect(vault.payload!.valuations.filter((v) => v.value === 520000)).toHaveLength(1)
    expect(store.netWorth).toBe(520500)
    expect(readNewSymbols).toHaveBeenCalledWith(['ABCD'])

    const files = w.findAll(id('result-file')).map((row) => row.text())
    expect(files[0]).toMatch(/march\.csv: 1 new record.*Sample a/s)
    expect(files[1]).toMatch(/april\.csv: 1 new record, 1 in another file here.*Sample a/s)
    expect(w.findAll(id('result-balance')).map((row) => row.text())).toEqual([expect.stringMatching(/Sample a\s*\$0\.00 → \$500\.00/)])
    expect(w.find(id('result-net-worth')).text()).toMatch(/\$500,000\.00 → \$520,500\.00/)
    expect(w.find(id('result-unpriced')).text()).toContain('No price yet for ABCD')
    expect(bar(w)).toContain('1 typed value')
    expect(field(w, 'Sample house').element).toHaveProperty('value', '')
    expect(button(w).attributes('disabled')).toBeDefined()
  })

  it('shows no net worth after the save when only files wait: their effect can depend on a price', async () => {
    open()
    const w = show()
    await drop(csvFile('march.csv', schwab(CASH)))
    expect(bar(w)).toContain('1 file')
    expect(bar(w)).toContain('Net worth now $500,000.00')
    expect(bar(w)).not.toMatch(/, after|\+\$/)
    expect(button(w).attributes('disabled')).toBeUndefined()
  })

  it('shows an account whose balance changes only with the price that a Sync reads after the save', async () => {
    const { vault } = open()
    const w = show()
    // A purchase at cost: the cash goes down by the value of the shares.
    await drop(csvFile('march.csv', schwab(BUY)))
    await save(w)
    expect(w.find(id('result-balance')).text()).toMatch(/Sample a\s*\$0\.00 → \$0\.00/)
    vault.mutatePayload((p) => {
      accountsOf(p).find((account) => account.id === 'a')!.currentBalance = 10
    })
    await flushPromises()
    expect(w.find(id('result-balance')).text()).toMatch(/\$0\.00 → \$10\.00/)
  })

  it('corrects the shown balances when a Sync reads the price after the save', async () => {
    const { vault } = open()
    const w = show()
    await drop(csvFile('march.csv', schwab(CASH, BUY)))
    await save(w)
    vault.mutatePayload((p) => {
      p.priceHistory.ABCD = [{ date: '2026-03-03', close: 12 }]
      accountsOf(p).find((account) => account.id === 'a')!.currentBalance = 510
    })
    await flushPromises()
    expect(w.find(id('result-unpriced')).exists()).toBe(false)
    expect(w.find(id('result-balance')).text()).toMatch(/\$0\.00 → \$510\.00/)
  })

  it('waits for the account of a file, and the bar names the file', async () => {
    const { vault } = open(['a', 'b'])
    const w = show()
    await drop(csvFile('march.csv', schwab(CASH)))
    await field(w, 'Sample house').setValue('520000')
    expect(bar(w)).toContain('march.csv needs an account.')
    expect(button(w).attributes('disabled')).toBeDefined()

    await press(w, 'Sample b')
    await flushPromises()
    expect(bar(w)).not.toContain('needs an account')
    await save(w)
    expect(vault.payload!.transactions.map((t) => t.accountId)).toEqual(['b'])
  })

  it('lets a file with an account change to another account', async () => {
    open(['a', 'b'])
    const w = show()
    await drop(csvFile('march.csv', schwab(CASH)))
    await press(w, 'Sample b')
    await flushPromises()
    expect(w.find(id('file-row')).text()).toContain('Schwab file for Sample b')
    await press(w, 'Change')
    await flushPromises()
    expect(bar(w)).toContain('march.csv needs an account.')
  })

  it('saves the good file, and says which file is left out before and after the save', async () => {
    const { vault, imports } = open()
    const w = show()
    await drop(csvFile('march.csv', schwab(CASH)), csvFile('contacts.csv', 'Name,Phone\nSample,1'))
    expect(w.findAll(id('file-row'))[1]!.text()).toContain('Not saved')
    expect(bar(w)).toContain('Not in the save: contacts.csv')
    await save(w)
    expect(vault.payload!.transactions).toHaveLength(1)
    expect(w.findAll(id('result-file'))[1]!.text()).toContain('contacts.csv: not saved.')
    expect(imports.files).toEqual([])
  })

  it('lists the rows of a Vestwell file that are left out, before and after the save', async () => {
    const { vault } = open()
    vault.mutatePayload((p) => p.assets.push(stockAccount('trad', { bank: Bank.VESTWELL, type: AccountType.TRADITIONAL401K })))
    const w = show()
    const contribution = 'Employee Contribution,,,$100.00,0,,03/05/2026,03/05/2026,2026,Salary Deferral'
    const unknown = Array.from({ length: 7 }, (_, i) => `Sample Kind ${i + 1},,,$5.00,0,,03/05/2026,03/05/2026,2026,Salary Deferral`)
    await drop(csvFile('report.csv', vestwell(contribution, ...unknown)))

    const listed = w.find(id('row-errors')).text()
    expect(listed).toContain('These rows are not imported:')
    expect(listed).toContain('Row 2: Transaction Type "Sample Kind 1"')
    expect(listed).toContain('Row 6: Transaction Type "Sample Kind 5"')
    expect(listed).toContain('and 2 more')

    await save(w)
    const result = w.find(id('result-file')).text()
    expect(result).toContain('1 new record, 7 rows with an error')
    expect(result).toContain('Not imported: Row 2: Transaction Type "Sample Kind 1"')
    expect(result).toContain('and 2 more')
    expect(vault.payload!.transactions).toHaveLength(1)
  })

  it('lists the left-out rows of a Vestwell file that has no account too', async () => {
    const { vault } = open()
    vault.mutatePayload((p) => p.assets.push(stockAccount('trad', { bank: Bank.VESTWELL, type: AccountType.TRADITIONAL401K })))
    const w = show()
    const row = (type: string, source: string) => `${type},,,$100.00,0,,03/05/2026,03/05/2026,2026,${source}`
    await drop(csvFile('trad.csv', vestwell(row('Employee Contribution', 'Salary Deferral'))))
    await drop(csvFile('roth.csv', vestwell(row('Employee Contribution', 'Employee Roth'), row('Sample Kind', 'Salary Deferral'))))

    const roth = w.findAll(id('file-row'))[1]!
    expect(roth.text()).toContain('Not saved')
    expect(roth.find(id('row-errors')).text()).toContain('Row 2: Transaction Type "Sample Kind"')

    await save(w)
    const result = w.findAll(id('result-file'))[1]!.text()
    expect(result).toContain('roth.csv: not saved.')
    expect(result).toContain('Not imported: Row 2: Transaction Type "Sample Kind"')
  })

  it('names the file that cannot go in when it is the only one', async () => {
    open()
    const w = show()
    await drop(csvFile('contacts.csv', 'Name,Phone\nSample,1'))
    expect(bar(w)).toContain('Not in the save: contacts.csv')
    expect(button(w).attributes('disabled')).toBeDefined()
    await w.find('button[aria-label="Take contacts.csv off the list"]').trigger('click')
    await flushPromises()
    expect(w.find(id('file-row')).exists()).toBe(false)
  })

  it('keeps the update when the file cannot be written, and the next save adds nothing twice', async () => {
    const { vault, saveVault, readNewSymbols } = open()
    saveVault.mockRejectedValueOnce(new Error('Permission denied'))
    const w = show()
    await drop(csvFile('march.csv', schwab(CASH, BUY)))
    await field(w, 'Sample house').setValue('520000')
    await save(w)

    expect(w.find(id('save-error')).text()).toContain('Permission denied')
    expect(button(w).text()).toBe('Save file again')
    expect(vault.payload!.transactions).toHaveLength(2)
    expect(w.findAll(id('result-file'))).toHaveLength(1)
    expect(readNewSymbols).not.toHaveBeenCalled()

    await drop(csvFile('april.csv', schwab(CASH, BUY)))
    await save(w)
    expect(saveVault).toHaveBeenCalledTimes(2)
    expect(vault.payload!.transactions).toHaveLength(2)
    expect(vault.payload!.valuations.filter((v) => v.value === 520000)).toHaveLength(1)
    expect(w.findAll(id('result-file')).map((row) => row.text().split(':')[0])).toEqual(['march.csv', 'april.csv'])
    expect(w.find(id('result-net-worth')).text()).toMatch(/\$500,000\.00 → \$520,500\.00/)
    expect(readNewSymbols).toHaveBeenCalledWith(['ABCD'])
  })

  it('forgets an update that a reload of the file took away', async () => {
    const { vault, saveVault } = open()
    const onDisk = JSON.parse(JSON.stringify(vault.payload)) as VaultPayload
    saveVault.mockRejectedValueOnce(new Error('The file is newer'))
    const w = show()
    await drop(csvFile('march.csv', schwab(CASH)))
    await save(w)
    expect(button(w).text()).toBe('Save file again')

    vault.payload = onDisk
    await flushPromises()
    expect(button(w).text()).toBe('Save update')
    expect(button(w).attributes('disabled')).toBeDefined()
    expect(w.find(id('save-error')).exists()).toBe(false)
    expect(w.find(id('import-result')).exists()).toBe(false)

    await drop(csvFile('april.csv', schwab(CASH)))
    await save(w)
    expect(vault.payload!.transactions).toHaveLength(1)
    expect(w.findAll(id('result-file')).map((row) => row.text().split(':')[0])).toEqual(['april.csv'])
  })

  it('does not call an update saved when the file was reloaded during the save', async () => {
    const { vault, saveVault, readNewSymbols } = open()
    const onDisk = JSON.parse(JSON.stringify(vault.payload)) as VaultPayload
    saveVault.mockImplementationOnce(async () => {
      vault.payload = onDisk
    })
    const w = show()
    await drop(csvFile('march.csv', schwab(CASH, BUY)))
    await button(w).trigger('click')
    await vi.waitFor(() => expect(saveVault).toHaveBeenCalled())
    await flushPromises()
    expect(w.find(id('save-success')).exists()).toBe(false)
    expect(w.find(id('import-result')).exists()).toBe(false)
    expect(readNewSymbols).not.toHaveBeenCalled()
  })

  it('starts to write the update before a click on Lock can come in', async () => {
    const { vault, saveVault, imports } = open()
    const commit = imports.commit
    vi.spyOn(imports, 'commit').mockImplementation((outcome) => {
      commit(outcome)
      setTimeout(() => vault.lockVault())
    })
    const openAtSave: boolean[] = []
    saveVault.mockImplementation(async () => void openAtSave.push(vault.payload !== null))
    const w = show()
    await drop(csvFile('march.csv', schwab(CASH)))
    await button(w).trigger('click')
    await vi.waitFor(() => expect(saveVault).toHaveBeenCalled())
    expect(openAtSave).toEqual([true])
    await vi.waitFor(() => expect(vault.payload).toBeNull())
  })

  it('changes nothing when the calculation fails', async () => {
    const { vault, saveVault, imports } = open()
    vi.spyOn(importApply, 'applyImport').mockImplementation(() => {
      throw new Error('A record has no date')
    })
    const w = show()
    await drop(csvFile('march.csv', schwab(CASH)))
    await field(w, 'Sample house').setValue('520000')
    const before = JSON.stringify(vault.payload)
    await save(w)
    expect(w.find(id('save-error')).text()).toContain('A record has no date')
    expect(JSON.stringify(vault.payload)).toBe(before)
    expect(saveVault).not.toHaveBeenCalled()
    expect(imports.files).toHaveLength(1)
    expect(field(w, 'Sample house').element).toHaveProperty('value', '520000')
    expect(button(w).text()).toBe('Save update')
  })

  it('changes nothing when a typed value cannot be saved', async () => {
    const { vault, store } = open()
    vi.spyOn(store, 'checkBalances').mockImplementation(() => {
      throw new Error('The date is not valid')
    })
    const w = show()
    await drop(csvFile('march.csv', schwab(CASH)))
    await field(w, 'Sample house').setValue('520000')
    await save(w)
    expect(w.find(id('save-error')).text()).toContain('The date is not valid')
    expect(vault.payload!.transactions).toEqual([])
  })
})

describe('the ticker of a fund', () => {
  const FILE = optum(optumBuy(FUND, '3/2/2026', 2, 50))

  it('asks once, and the save waits for the answer', async () => {
    const { vault } = open()
    const w = show()
    await drop(csvFile('hsa.csv', FILE))
    expect(w.findAll(id('fund-ticker'))).toHaveLength(1)
    expect(w.find(id('fund-ticker')).text()).toContain(FUND)
    expect(bar(w)).toContain(`hsa.csv needs the ticker of ${FUND}.`)
    expect(button(w).attributes('disabled')).toBeDefined()

    await w.find(`${id('fund-ticker')} input[type="text"]`).setValue('smplx')
    await flushPromises()
    expect(bar(w)).not.toContain('needs')
    await save(w)
    expect(vault.payload!.fundTickers).toEqual({ [FUND]: 'SMPLX' })
    expect(vault.payload!.positions.map((p) => [p.symbol, p.quantity])).toEqual([['SMPLX', 2]])

    await drop(csvFile('hsa-2.csv', optum(optumBuy(FUND, '4/2/2026', 1, 51))))
    expect(w.findAll(`${id('file-row')} ${id('fund-ticker')}`)).toHaveLength(0)
    expect(button(w).attributes('disabled')).toBeUndefined()
  })

  it('takes "It has no ticker" as an answer', async () => {
    const { vault } = open()
    const w = show()
    await drop(csvFile('hsa.csv', FILE))
    await w.find(`${id('fund-ticker')} input[type="checkbox"]`).setValue(true)
    await flushPromises()
    await save(w)
    expect(vault.payload!.fundTickers).toEqual({ [FUND]: null })
    expect(vault.payload!.positions.map((p) => p.symbol)).toEqual([FUND])
  })

  it('changes a saved ticker with the same Save, and says how many records move', async () => {
    const { vault } = open()
    const w = show()
    await drop(csvFile('hsa.csv', FILE))
    await w.find(`${id('fund-ticker')} input[type="text"]`).setValue('WRNGX')
    await flushPromises()
    await save(w)

    await w.find(`button[aria-label="Change the ticker of ${FUND}"]`).trigger('click')
    const input = w.find(`${id('fund-list')} input[type="text"]`)
    await input.setValue('')
    await flushPromises()
    expect(bar(w)).toContain(`${FUND} needs a ticker.`)
    await input.setValue('SMPLX')
    await flushPromises()
    expect(w.find(id('fund-move')).text()).toContain(`1 saved record of ${FUND} moves to SMPLX.`)
    expect(bar(w)).toContain('1 changed ticker')
    await save(w)
    expect(vault.payload!.positions.map((p) => [p.symbol, p.quantity])).toEqual([['SMPLX', 2]])
    expect(w.find(id('result-change')).text()).toContain(`1 saved record of ${FUND} moved to SMPLX.`)
  })
})
