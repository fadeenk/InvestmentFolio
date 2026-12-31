import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import SettingsPage from '~/pages/settings.vue'
import { useCryptoStore } from '~/stores/crypto.store'
import { useSyncStore } from '~/stores/sync.store'
import { useVaultStore } from '~/stores/vault.store'
import { useDataStore } from '~/stores/data.store'
import { useNetWorthStore } from '~/stores/netWorth.store'
import { AccountType, AssetKind, Bank, CostBasisMethod, DateFormat, Theme, TimeRange } from '~/types/enums'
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
  return mount(SettingsPage, {
    global: {
      stubs: {
        NuxtLink: { template: '<a><slot /></a>' },
        UPopover: { template: '<div><slot /></div>' },
        UTextarea: {
          props: ['modelValue'],
          emits: ['update:modelValue'],
          template: '<textarea :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
        },
        UButton: {
          props: ['label', 'disabled'],
          emits: ['click'],
          template: '<button :disabled="disabled" @click="$emit(\'click\')">{{ label }}</button>',
        },
        USwitch: {
          props: ['modelValue', 'label'],
          emits: ['update:modelValue'],
          template: '<input type="checkbox" :aria-label="label" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)" />',
        },
        USelect: {
          props: ['modelValue', 'items', 'value'],
          template:
            '<select :value="modelValue ?? value"><option v-for="item in items" :key="item.value" :value="item.value">{{ item.label }}</option></select>',
        },
        UInput: {
          props: ['modelValue', 'type', 'placeholder'],
          emits: ['update:modelValue'],
          template:
            '<input :type="type ?? \'text\'" :placeholder="placeholder" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
        },
      },
    },
  })
}

describe('settings page', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const vault = useVaultStore()
    vault.payload = createPayload()
    vault.status = VaultStatus.UNLOCKED
    vi.stubGlobal('confirm', vi.fn().mockReturnValue(false))
  })

  it('renders settings sections', () => {
    const wrapper = mountPage()
    const text = wrapper.text()

    expect(text).toContain('Bank files')
    expect(text).toContain('Account management')
    expect(text).toContain('Vault management')
    expect(text).toContain('Display preferences')
    expect(text).toContain('Change passphrase')
  })

  it('sends the user to the Update page for a bank file, and has no import of its own', () => {
    const wrapper = mountPage()
    expect(wrapper.find('[to="/net-worth/update"]').text()).toBe('Update balances')
    expect(wrapper.find('input[type="file"]').exists()).toBe(false)
    expect(wrapper.text()).not.toMatch(/Import CSV|Transaction import|Deduplicated|Refresh Prices/)
  })

  it('has the switch for a Sync on open: on when the file says nothing, and saved in the file', async () => {
    const vault = useVaultStore()
    const wrapper = mountPage()
    const toggle = () => wrapper.find<HTMLInputElement>('[aria-label="Sync when I open the file"]')
    expect(toggle().element.checked).toBe(true)

    await toggle().setValue(false)
    expect(vault.payload!.syncOnOpen).toBe(false)
    expect(vault.hasUnsavedChanges).toBe(true)

    await toggle().setValue(true)
    expect(vault.payload!.syncOnOpen).toBe(true)
  })

  it('reads all fund data again on request, and has no price button', async () => {
    const sync = useSyncStore()
    sync.readAllFundData = vi.fn()
    const wrapper = mountPage()
    const labels = wrapper.findAll('button').map((b) => b.text())
    expect(labels).not.toContain('Refresh Prices')

    await wrapper.findAll('button')[labels.indexOf('Read all fund data again')]!.trigger('click')
    expect(sync.readAllFundData).toHaveBeenCalledTimes(1)
  })

  it('says which lot a sale uses, and offers no choice that does nothing', () => {
    const wrapper = mountPage()

    expect(wrapper.text()).toContain('Stocks sell the oldest lot first')
    expect(wrapper.find('[aria-label="Cost basis method"]').exists()).toBe(false)
    expect(wrapper.find('[aria-label="Default cost basis method"]').exists()).toBe(false)
    expect(wrapper.html()).not.toContain('AverageCost')
  })

  it('calls vault passphrase update when form is valid', async () => {
    const vault = useVaultStore()
    const changeSpy = vi.spyOn(vault, 'changePassphrase').mockResolvedValue(undefined)

    const wrapper = mountPage()
    const passInputs = wrapper.findAll('input[type="password"]')
    await passInputs[0]!.setValue('old-passphrase')
    await passInputs[1]!.setValue('new-passphrase')
    await passInputs[2]!.setValue('new-passphrase')

    const button = wrapper.findAll('button').find((item) => item.text() === 'Change passphrase')
    expect(button).toBeTruthy()
    await button!.trigger('click')

    expect(changeSpy).toHaveBeenCalledWith('old-passphrase', 'new-passphrase')
    expect(wrapper.text()).toContain('Passphrase updated successfully.')
  })

  it('shows validation error when confirmation does not match', async () => {
    const vault = useVaultStore()
    const changeSpy = vi.spyOn(vault, 'changePassphrase').mockResolvedValue(undefined)

    const wrapper = mountPage()
    const passInputs = wrapper.findAll('input[type="password"]')
    await passInputs[0]!.setValue('old-passphrase')
    await passInputs[1]!.setValue('new-passphrase')
    await passInputs[2]!.setValue('different')

    const button = wrapper.findAll('button').find((item) => item.text() === 'Change passphrase')
    await button!.trigger('click')

    expect(changeSpy).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('New passphrase and confirmation do not match.')
  })

  it('leaves the exchange keys out of the JSON export', async () => {
    const vault = useVaultStore()
    vault.payload!.exchangeConnections = [
      {
        id: 'x1',
        provider: 'etherscan',
        accountId: 'c1',
        lastSyncedAt: null,
        startDate: null,
        apiKey: 'madeupkey-for-export-test',
        address: `0x${'a'.repeat(40)}`,
        chainId: 1,
        lastBlock: 0,
      },
    ]
    let blob: Blob | undefined
    const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL }
    URL.createObjectURL = (value: Blob | MediaSource) => {
      blob = value as Blob
      return 'blob:test'
    }
    URL.revokeObjectURL = () => {}
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    const wrapper = mountPage()
    try {
      await wrapper
        .findAll('button')
        .find((item) => item.text() === 'Export vault JSON')!
        .trigger('click')
    } finally {
      URL.createObjectURL = original.create
      URL.revokeObjectURL = original.revoke
    }

    const text = await blob!.text()
    expect(text).not.toContain('madeupkey-for-export-test')
    expect(JSON.parse(text).exchangeConnections).toEqual([])
    expect(vault.payload!.exchangeConnections).toHaveLength(1)
  })

  it('deletes the exchange keys with the rest of the vault data', async () => {
    vi.stubGlobal('confirm', vi.fn().mockReturnValue(true))
    const vault = useVaultStore()
    vault.payload!.exchangeConnections = [
      { id: 'x1', provider: 'coinbase', accountId: 'c1', lastSyncedAt: null, startDate: null, keyName: 'organizations/o/apiKeys/k', privateKey: 'PEM' },
    ]
    vault.payload!.worthlessCoins = ['ABC']
    vault.payload!.lastFullSyncAt = '2026-01-01T10:00:00.000Z'
    vault.payload!.priceGaps = { ABCD: { from: '2026-01-01', askedOn: '2026-02-01' } }
    vault.payload!.fundTickers = { 'SAMPLE INDEX FUND - A': 'SMPLX' }
    const reset = vi.spyOn(useSyncStore(), 'reset')

    const wrapper = mountPage()
    await wrapper
      .findAll('button')
      .find((item) => item.text() === 'Delete vault data')!
      .trigger('click')

    expect(vault.payload!.exchangeConnections).toEqual([])
    expect(vault.payload!.worthlessCoins).toEqual([])
    expect(vault.payload!.closedLots).toEqual([])
    expect(vault.payload!.lastFullSyncAt).toBeUndefined()
    expect(vault.payload!.priceGaps).toBeUndefined()
    expect(vault.payload!.fundTickers).toBeUndefined()
    // A running Sync would put the deleted records back.
    expect(reset).toHaveBeenCalledTimes(1)
  })

  it('triggers rebuildLedger on confirmation', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const dataStore = useDataStore()
    let rebuildCalled = false
    dataStore.rebuildLedger = async () => {
      rebuildCalled = true
    }

    const wrapper = mountPage()
    const button = wrapper.findAll('button').find((item) => item.text() === 'Rebuild ledger')
    await button!.trigger('click')

    expect(rebuildCalled).toBe(true)
  })

  it('no longer offers the Google Sheets push', () => {
    const text = mountPage().text()

    expect(text).not.toContain('Google Sheets')
    expect(text).not.toContain('OAuth')
    expect(text).not.toContain('Client ID')
  })
})

/** Catch what the page downloads. `names` holds the file name of each click on a download link. */
function captureDownloads() {
  const blobs: Blob[] = []
  const names: string[] = []
  const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL }
  URL.createObjectURL = (value: Blob | MediaSource) => {
    blobs.push(value as Blob)
    return 'blob:test'
  }
  URL.revokeObjectURL = () => {}
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    names.push(this.download)
  })
  return {
    blobs,
    names,
    restore() {
      URL.createObjectURL = original.create
      URL.revokeObjectURL = original.revoke
    },
  }
}

describe('settings page: institution of an account', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const vault = useVaultStore()
    vault.payload = createPayload()
    vault.status = VaultStatus.UNLOCKED
    useDataStore().addAccount({ bank: Bank.OTHER, type: AccountType.CASH, displayName: 'Sample savings', accountNumber: '1111' })
  })

  async function saveInstitution(wrapper: ReturnType<typeof mountPage>, name: string): Promise<void> {
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Edit')!
      .trigger('click')
    await wrapper.find('input[placeholder="Institution (bank or broker name)"]').setValue(name)
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Save changes')!
      .trigger('click')
  }

  it('saves the institution trimmed, shows it in the list, and removes it when cleared', async () => {
    const wrapper = mountPage()

    await saveInstitution(wrapper, '  Sample Bank ')
    const saved = useVaultStore().payload!.assets[0]!
    expect(saved).toMatchObject({ institution: 'Sample Bank' })
    expect(saved).not.toHaveProperty('coverage')
    expect(wrapper.find('[data-testid="managed-account"]').text()).toContain('Sample Bank')

    await saveInstitution(wrapper, '')
    expect(useVaultStore().payload!.assets[0]).not.toHaveProperty('institution')
  })
})

describe('settings page: note of an account', () => {
  const NOTE = 'First line\n\nThird line'

  beforeEach(() => {
    setActivePinia(createPinia())
    const vault = useVaultStore()
    vault.payload = createPayload()
    vault.status = VaultStatus.UNLOCKED
  })

  function press(wrapper: ReturnType<typeof mountPage>, label: string): Promise<void> {
    return wrapper
      .findAll('button')
      .find((b) => b.text() === label)!
      .trigger('click')
  }

  function noteField(wrapper: ReturnType<typeof mountPage>) {
    return wrapper.get<HTMLTextAreaElement>('textarea[aria-label="Account notes"]')
  }

  function savedAccounts() {
    return useVaultStore().payload!.assets
  }

  it('adds an account with a note, and empties the field for the next one', async () => {
    const wrapper = mountPage()

    await wrapper.get('input[aria-label="Account display name"]').setValue('Sample savings')
    await wrapper.get('input[aria-label="Account number"]').setValue('1111')
    await noteField(wrapper).setValue(NOTE)
    await press(wrapper, 'Add account')

    expect(savedAccounts()).toMatchObject([{ displayName: 'Sample savings', notes: NOTE }])
    expect(noteField(wrapper).element.value).toBe('')
  })

  it.each([
    ['an investment account', () => useDataStore().addAccount({ bank: Bank.OTHER, type: AccountType.BROKERAGE, displayName: 'Sample', accountNumber: '1111' })],
    ['a cash account', () => useDataStore().addAccount({ bank: Bank.OTHER, type: AccountType.CASH, displayName: 'Sample', accountNumber: '1111' })],
    ['a crypto account, which has no account number', () => useCryptoStore().addAccount('Sample')],
  ])('edits the note of %s', async (_name, add) => {
    add()
    const wrapper = mountPage()

    await press(wrapper, 'Edit')
    await noteField(wrapper).setValue(NOTE)
    await press(wrapper, 'Save changes')

    expect(savedAccounts()).toMatchObject([{ displayName: 'Sample', notes: NOTE }])
    await press(wrapper, 'Edit')
    expect(noteField(wrapper).element.value).toBe(NOTE)
  })

  it('does not take the number away from an account that has one', async () => {
    useDataStore().addAccount({ bank: Bank.OTHER, type: AccountType.CASH, displayName: 'Sample savings', accountNumber: '1111' })
    const wrapper = mountPage()

    await press(wrapper, 'Edit')
    await wrapper.get('input[aria-label="Account number"]').setValue('')
    await press(wrapper, 'Save changes')

    expect(savedAccounts()).toMatchObject([{ accountNumber: '1111' }])
  })

  it('shows the note icon only on the account that has a note', () => {
    const data = useDataStore()
    data.addAccount({ bank: Bank.OTHER, type: AccountType.CASH, displayName: 'Sample savings', accountNumber: '1111', notes: NOTE })
    data.addAccount({ bank: Bank.OTHER, type: AccountType.CASH, displayName: 'Sample checking', accountNumber: '2222' })
    const wrapper = mountPage()

    const rows = wrapper.findAll('[data-testid="managed-account"]')
    expect(rows.map((row) => row.findAll('[aria-label^="Note: "]').map((b) => b.attributes('aria-label')))).toEqual([['Note: Sample savings'], []])
  })
})

describe('settings page: CSV export', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const vault = useVaultStore()
    vault.payload = createPayload()
    vault.status = VaultStatus.UNLOCKED
    const store = useNetWorthStore()
    store.addAsset({ kind: AssetKind.Property, displayName: 'Sample house', initialValue: 400000, initialDate: '2025-01-01' })
    useDataStore().addAccount({
      bank: Bank.OTHER,
      type: AccountType.BROKERAGE,
      displayName: 'Sample brokerage',
      accountNumber: '123456789',
      initialBalance: 0,
    })
  })

  it('downloads the items as a CSV file that has no account number', async () => {
    const downloads = captureDownloads()
    const wrapper = mountPage()
    try {
      await wrapper
        .findAll('button')
        .find((item) => item.text() === 'Export net worth CSV')!
        .trigger('click')
    } finally {
      downloads.restore()
    }

    expect(downloads.names).toHaveLength(1)
    expect(downloads.names[0]).toMatch(/^ifolio-net-worth-\d{4}-\d{2}-\d{2}\.csv$/)
    expect(downloads.blobs[0]!.type).toBe('text/csv')
    const text = await downloads.blobs[0]!.text()
    expect(text.startsWith('Type,Kind,Name,Owner,Share %')).toBe(true)
    expect(text).toContain('Asset,Property,Sample house,Me,100,No,Yes,400000,400000,368000,2025-01-01,,')
    expect(text).toContain('Sample brokerage')
    expect(text).not.toContain('123456789')
  })

  it('downloads the Valuations as a CSV file', async () => {
    const downloads = captureDownloads()
    const wrapper = mountPage()
    try {
      await wrapper
        .findAll('button')
        .find((item) => item.text() === 'Export valuations CSV')!
        .trigger('click')
    } finally {
      downloads.restore()
    }

    expect(downloads.names[0]).toMatch(/^ifolio-valuations-\d{4}-\d{2}-\d{2}\.csv$/)
    const text = await downloads.blobs[0]!.text()
    expect(text).toBe('Date,Type,Kind,Name,Value,Note\r\n2025-01-01,Asset,Property,Sample house,400000,\r\n')
  })
})

describe('settings page: after-tax rates and reminders', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const vault = useVaultStore()
    vault.payload = createPayload()
    vault.status = VaultStatus.UNLOCKED
  })

  it('shows the rates of the file', () => {
    const wrapper = mountPage()

    expect(wrapper.text()).toContain('After-tax rates and reminders')
    expect((wrapper.find('input[aria-label="Long-term gains rate"]').element as HTMLInputElement).value).toBe('15')
    expect((wrapper.find('input[aria-label="Short-term gains rate"]').element as HTMLInputElement).value).toBe('24')
    expect((wrapper.find('input[aria-label="Income tax rate"]').element as HTMLInputElement).value).toBe('22')
    expect((wrapper.find('input[aria-label="Property sale cost"]').element as HTMLInputElement).value).toBe('8')
    expect((wrapper.find('input[aria-label="Property reminder days"]').element as HTMLInputElement).value).toBe('90')
    expect((wrapper.find('input[aria-label="Vehicle reminder days"]').element as HTMLInputElement).value).toBe('180')
  })

  it('saves new rates and reminder ages in the file', async () => {
    const vault = useVaultStore()
    const wrapper = mountPage()

    await wrapper.find('input[aria-label="Long-term gains rate"]').setValue('20')
    await wrapper.find('input[aria-label="Property sale cost"]').setValue('6.5')
    await wrapper.find('input[aria-label="Property reminder days"]').setValue('45')
    await wrapper
      .findAll('button')
      .find((item) => item.text() === 'Save rates and reminders')!
      .trigger('click')

    expect(vault.payload!.afterTaxSettings).toEqual({ longTermRatePct: 20, shortTermRatePct: 24, incomeRatePct: 22, propertySaleCostPct: 6.5 })
    expect(vault.payload!.reminderDays.property).toBe(45)
    expect(wrapper.text()).toContain('Saved')
  })

  it('shows an error and changes nothing for a rate above 100', async () => {
    const vault = useVaultStore()
    const wrapper = mountPage()

    await wrapper.find('input[aria-label="Short-term gains rate"]').setValue('120')
    await wrapper
      .findAll('button')
      .find((item) => item.text() === 'Save rates and reminders')!
      .trigger('click')

    expect(wrapper.find('[role="alert"]').text()).toContain('between 0 and 100')
    expect(vault.payload!.afterTaxSettings.shortTermRatePct).toBe(24)
  })

  it('shows an error for a reminder age that is not a whole number', async () => {
    const vault = useVaultStore()
    const wrapper = mountPage()

    await wrapper.find('input[aria-label="Long-term gains rate"]').setValue('20')
    await wrapper.find('input[aria-label="Vehicle reminder days"]').setValue('1.5')
    await wrapper
      .findAll('button')
      .find((item) => item.text() === 'Save rates and reminders')!
      .trigger('click')

    expect(wrapper.find('[role="alert"]').text()).toContain('whole number')
    expect(vault.payload!.reminderDays.vehicle).toBe(180)
    // The valid rate beside the bad age is not saved either.
    expect(vault.payload!.afterTaxSettings.longTermRatePct).toBe(15)
  })
})
