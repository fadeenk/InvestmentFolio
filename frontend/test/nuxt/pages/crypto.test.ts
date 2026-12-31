import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CryptoConnections from '~/components/crypto/CryptoConnections.vue'
import CryptoTransfers from '~/components/crypto/CryptoTransfers.vue'
import CryptoUncategorized from '~/components/crypto/CryptoUncategorized.vue'
import CryptoPage from '~/pages/crypto/index.vue'
import CryptoTaxPage from '~/pages/crypto/tax.vue'
import { useSyncStore } from '~/stores/sync.store'
import { useVaultStore } from '~/stores/vault.store'
import { TransactionType } from '~/types/enums'
import { TermType, VaultStatus } from '~/types/vault'
import { recalculateDerivedDataFromTransactions } from '~/utils/ledger'
import { BUY, IN, OUT, SELL, cryptoAccount, cryptoPayload, cryptoTx } from '../../helpers/crypto'

const stubs = {
  NuxtLink: { template: '<a><slot /></a>' },
  UPopover: { template: '<div><slot /></div>' },
  UButton: {
    props: ['label'],
    template: '<button>{{ label }}</button>',
  },
  UInput: {
    props: ['modelValue', 'type', 'placeholder'],
    emits: ['update:modelValue'],
    template: '<input :type="type ?? \'text\'" :placeholder="placeholder" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
  },
  UTextarea: {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: '<textarea :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
  },
  UFormField: { template: '<div><slot /></div>' },
  USelect: { template: '<select />' },
  CryptoConnections: { template: '<div data-testid="connections" />' },
}

function unlock(configure: (payload: ReturnType<typeof cryptoPayload>) => void = () => {}): ReturnType<typeof cryptoPayload> {
  const vault = useVaultStore()
  const payload = cryptoPayload({
    transactions: [
      cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 2, price: 100, date: '2024-01-01T12:00:00' }),
      cryptoTx({ accountId: 'w1', type: SELL, symbol: 'BTC', quantity: 1, price: 300, date: '2024-02-01T12:00:00' }),
      cryptoTx({ accountId: 'w1', type: TransactionType.Staking, symbol: 'ETH', quantity: 1, price: 50, date: '2024-03-01T12:00:00' }),
    ],
  })
  configure(payload)
  recalculateDerivedDataFromTransactions(payload)
  vault.payload = payload
  vault.status = VaultStatus.UNLOCKED
  return payload
}

describe('crypto page', () => {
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
    vault.payload = cryptoPayload()
    vault.status = VaultStatus.LOCKED

    wrapper = mount(CryptoPage, { global: { stubs } })

    expect(wrapper.text()).toContain('Unlock your vault to see your crypto.')
  })

  it('lists the coins held with their value', () => {
    unlock()

    wrapper = mount(CryptoPage, { global: { stubs } })

    const text = wrapper.text()
    expect(text).toContain('BTC')
    expect(text).toContain('ETH')
    // 1 BTC left at the newest own trade price (300)
    expect(text).toContain('$300.00')
    expect(text).toContain('your own trades')
  })

  it('shows "price is old" for a coin whose newest price is more than a week old', () => {
    unlock((p) => {
      // Newer than the own trades (2024-02-01), and far older than a week.
      p.priceHistory['BTC-USD'] = [{ date: '2024-06-01', close: 7000 }]
    })

    wrapper = mount(CryptoPage, { global: { stubs } })

    const note = wrapper.find('[data-testid="price-old"]').text()
    expect(note).toContain('price is old')
    expect(note).toContain('Yahoo')
  })

  it('marks a coin worthless from the table', async () => {
    const payload = unlock()
    wrapper = mount(CryptoPage, { global: { stubs } })

    const button = wrapper.findAll('button').find((b) => b.text() === 'Mark worthless')
    await button!.trigger('click')

    expect(payload.worthlessCoins.length).toBe(1)
    expect(wrapper.text()).toContain('Worthless')
  })

  it('has no Sync or price button of its own, and keeps the tax report', () => {
    unlock()
    wrapper = mount(CryptoPage, { global: { stubs } })

    const labels = wrapper.findAll('button').map((b) => b.text())
    expect(labels.filter((label) => /sync|refresh/i.test(label))).toEqual([])
    expect(labels).toContain('Tax report')
  })

  it('lists a sale with no tax lot under "Check these records"', () => {
    unlock((p) => {
      p.transactions.push(cryptoTx({ accountId: 'w2', type: SELL, symbol: 'BTC', quantity: 1, price: 10, date: '2024-04-01T12:00:00' }))
    })

    wrapper = mount(CryptoPage, { global: { stubs } })

    expect(wrapper.find('[data-testid="warnings"]').text()).toContain('no tax lot')
  })

  it('shows a Sync result with what was added and what was skipped', async () => {
    unlock()
    useSyncStore().lastExchangeResult = {
      connections: [
        {
          connectionId: 'x1',
          provider: 'coinbase',
          accountName: 'Sample exchange',
          added: 4,
          duplicates: 2,
          updated: 0,
          skipped: { fiat_deposit: 3 },
          withoutPrice: 0,
          uncategorized: 2,
          requests: 5,
          error: null,
        },
      ],
      transfersLinked: 1,
      unlistedCoins: ['OBSCURE'],
      priceFailedCoins: ['SLOW'],
    }
    wrapper = mount(CryptoPage, { global: { stubs } })

    const text = wrapper.find('[data-testid="sync-result"]').text()
    expect(text).toContain('4 added, 2 already in the file, skipped 3 fiat_deposit, 2 uncategorized: check')
    expect(text).toContain('Yahoo has no price for OBSCURE')
    expect(text).toContain('1 transfer(s)')
    expect(text).toContain('Could not read the price of SLOW')
  })

  it('shows how many saved records took a new fee', () => {
    unlock()
    useSyncStore().lastExchangeResult = {
      connections: [
        {
          connectionId: 'x1',
          provider: 'coinbase',
          accountName: 'Sample exchange',
          added: 0,
          duplicates: 49,
          updated: 12,
          skipped: {},
          withoutPrice: 0,
          uncategorized: 0,
          requests: 5,
          error: null,
        },
      ],
      transfersLinked: 0,
      unlistedCoins: [],
      priceFailedCoins: [],
    }
    wrapper = mount(CryptoPage, { global: { stubs } })

    const text = wrapper.find('[data-testid="sync-result"]').text()
    expect(text).toContain('0 added, 49 already in the file, 12 updated')
  })
})

describe('crypto tax page', () => {
  let wrapper: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
  })

  it('shows the sales and the income of the newest year', () => {
    unlock()

    wrapper = mount(CryptoTaxPage, { global: { stubs } })

    const totals = wrapper.find('[data-testid="gain-totals"]').text()
    // 1 BTC sold for 300 that cost 100
    expect(totals).toContain('Short term')
    expect(totals).toContain('$200.00')
    expect(wrapper.text()).toContain('1 BTC')
    expect(wrapper.find('[data-testid="income-totals"]').text()).toContain('Staking rewards')
    expect(wrapper.find('[data-testid="income-totals"]').text()).toContain('$50.00')
  })

  it('marks long-term sales', () => {
    unlock((p) => {
      p.transactions = [
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 100, date: '2022-01-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: SELL, symbol: 'BTC', quantity: 1, price: 150, date: '2024-01-05T12:00:00' }),
      ]
    })
    const vault = useVaultStore()

    wrapper = mount(CryptoTaxPage, { global: { stubs } })

    expect(vault.payload!.closedLots[0]!.termType).toBe(TermType.LONG_TERM)
    expect(wrapper.text()).toContain('Long')
  })

  it('says so when there is nothing to report', () => {
    unlock((p) => {
      p.transactions = []
    })

    wrapper = mount(CryptoTaxPage, { global: { stubs } })

    expect(wrapper.text()).toContain('No crypto sales in')
    expect(wrapper.text()).toContain('No crypto income in')
  })

  it('shows an unlock prompt when the vault is locked', () => {
    const vault = useVaultStore()
    vault.payload = cryptoPayload()
    vault.status = VaultStatus.LOCKED

    wrapper = mount(CryptoTaxPage, { global: { stubs } })

    expect(wrapper.text()).toContain('Unlock your vault to see the crypto tax report.')
  })
})

describe('crypto transfers', () => {
  let wrapper: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    setActivePinia(createPinia())
    const vault = useVaultStore()
    const payload = cryptoPayload({
      transactions: [
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 100, date: '2024-01-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: OUT, symbol: 'BTC', quantity: 1, price: 150, date: '2024-02-01T12:00:00', linkId: 'L1' }),
        cryptoTx({ accountId: 'w2', type: IN, symbol: 'BTC', quantity: 1, price: 150, date: '2024-02-01T12:05:00', linkId: 'L1' }),
      ],
    })
    recalculateDerivedDataFromTransactions(payload)
    vault.payload = payload
    vault.status = VaultStatus.UNLOCKED
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('lists a matched transfer with both wallets', () => {
    wrapper = mount(CryptoTransfers, { global: { stubs } })

    const text = wrapper.find('[data-testid="transfers"]').text()
    expect(text).toContain('1 BTC')
    expect(text).toContain('Sample wallet w1')
    expect(text).toContain('Sample wallet w2')
  })

  it('unlinks a pair after the user confirms', async () => {
    vi.stubGlobal('confirm', vi.fn().mockReturnValue(true))
    wrapper = mount(CryptoTransfers, { global: { stubs } })

    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Unlink')!
      .trigger('click')

    const payload = useVaultStore().payload!
    expect(payload.transactions.every((t) => !t.linkId || t.linkId.startsWith('unlinked:'))).toBe(true)
    expect(wrapper.find('[data-testid="transfers"]').exists()).toBe(false)
  })

  it('keeps the pair when the user does not confirm', async () => {
    vi.stubGlobal('confirm', vi.fn().mockReturnValue(false))
    wrapper = mount(CryptoTransfers, { global: { stubs } })

    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Unlink')!
      .trigger('click')

    expect(useVaultStore().payload!.transactions.filter((t) => t.linkId === 'L1')).toHaveLength(2)
  })

  it('names both coins and both quantities of a coin migration', () => {
    useVaultStore().payload!.transactions = [
      cryptoTx({ accountId: 'w1', type: OUT, symbol: 'MKR', quantity: 2, price: 1500, date: '2026-01-14T14:00:00', linkId: 'coinbase-migration:m' }),
      cryptoTx({ accountId: 'w1', type: IN, symbol: 'SKY', quantity: 48000, price: 0.0625, date: '2026-01-14T14:00:02', linkId: 'coinbase-migration:m' }),
    ]

    wrapper = mount(CryptoTransfers, { global: { stubs } })

    expect(wrapper.find('[data-testid="transfers"]').text()).toContain('2 MKR → 48,000 SKY (coin migration)')
  })

  it('shows nothing when there are no transfers', () => {
    useVaultStore().payload!.transactions = []

    wrapper = mount(CryptoTransfers, { global: { stubs } })

    expect(wrapper.find('[data-testid="transfers"]').exists()).toBe(false)
  })
})

describe('uncategorized records', () => {
  let wrapper: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    setActivePinia(createPinia())
    unlock((payload) => {
      payload.transactions.push(
        cryptoTx({ id: 'u-in', accountId: 'w1', type: IN, symbol: 'BTC', quantity: 0.01, price: 30000, date: '2024-04-01T12:00:00', uncategorized: true }),
        cryptoTx({ id: 'u-out', accountId: 'w1', type: OUT, symbol: 'BTC', quantity: 0.001, price: 30000, date: '2024-04-02T12:00:00', uncategorized: true }),
      )
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
  })

  function buttonsOf(testId: string) {
    return wrapper!.find(`[data-testid="${testId}"]`).findAll('button')
  }

  it('lists each record with the choices it allows', () => {
    wrapper = mount(CryptoUncategorized, { global: { stubs } })

    const text = wrapper.find('[data-testid="uncategorized"]').text()
    expect(text).toContain('0.01 BTC')
    expect(buttonsOf('uncategorized-u-in').map((b) => b.text())).toEqual(['Keep as transfer', 'Staking', 'Earn', 'Airdrop', 'Mining'])
    expect(buttonsOf('uncategorized-u-out').map((b) => b.text())).toEqual(['Keep as transfer'])
  })

  it('makes a record income when the user picks a type', async () => {
    wrapper = mount(CryptoUncategorized, { global: { stubs } })

    await buttonsOf('uncategorized-u-in')
      .find((b) => b.text() === 'Mining')!
      .trigger('click')

    const payload = useVaultStore().payload!
    expect(payload.transactions.find((t) => t.id === 'u-in')).toMatchObject({ type: TransactionType.Mining, uncategorized: false })
    expect(wrapper.find('[data-testid="uncategorized-u-in"]').exists()).toBe(false)
  })

  it('moves settled records to a closed list where coins that arrived can be changed again', async () => {
    wrapper = mount(CryptoUncategorized, { global: { stubs } })

    for (const id of ['u-in', 'u-out']) {
      await buttonsOf(`uncategorized-${id}`)
        .find((b) => b.text() === 'Keep as transfer')!
        .trigger('click')
    }

    expect(wrapper.find('[data-testid="uncategorized"]').exists()).toBe(false)
    const checked = wrapper.find('[data-testid="checked-records"]')
    expect(checked.element.tagName).toBe('DETAILS')
    expect(checked.attributes('open')).toBeUndefined()
    expect(checked.find('summary').text()).toBe('Checked Coinbase records (1)')
    expect(wrapper.find('[data-testid="checked-u-out"]').exists()).toBe(false)

    await buttonsOf('checked-u-in')
      .find((b) => b.text() === 'Earn')!
      .trigger('click')

    expect(useVaultStore().payload!.transactions.find((t) => t.id === 'u-in')).toMatchObject({ type: TransactionType.Earn, uncategorized: false })
    expect(wrapper.find('[data-testid="checked-u-in"]').text()).toContain('Now: Earn')
  })

  it('shows nothing when no record was uncategorized', () => {
    useVaultStore().payload!.transactions = []

    wrapper = mount(CryptoUncategorized, { global: { stubs } })

    expect(wrapper.html()).not.toContain('uncategorized')
    expect(wrapper.find('[data-testid="checked-records"]').exists()).toBe(false)
  })
})

describe('crypto connections', () => {
  let wrapper: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    setActivePinia(createPinia())
    const vault = useVaultStore()
    vault.payload = cryptoPayload({ assets: [] })
    vault.status = VaultStatus.UNLOCKED
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
  })

  it('adds a crypto account and then a Coinbase connection, and never shows the key', async () => {
    const vault = useVaultStore()
    wrapper = mount(CryptoConnections, { global: { stubs: { ...stubs, CryptoConnections: false } } })

    await wrapper.find('input[aria-label="New crypto account name"]').setValue('Sample exchange')
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Add account')!
      .trigger('click')

    expect(vault.payload!.assets.map((a) => a.displayName)).toEqual(['Sample exchange'])

    await wrapper.find('input[aria-label="Coinbase API key name"]').setValue('organizations/o/apiKeys/key-1')
    await wrapper.find('textarea[aria-label="Coinbase private key"]').setValue('-----BEGIN EC PRIVATE KEY-----\nMADEUP\n-----END EC PRIVATE KEY-----')
    await wrapper.find('input[aria-label="Start date"]').setValue('2026-11-26')
    await wrapper.find('form').trigger('submit')

    expect(vault.payload!.exchangeConnections).toHaveLength(1)
    expect(vault.payload!.exchangeConnections[0]).toMatchObject({ startDate: '2026-11-26' })
    expect(wrapper.text()).toContain('Coinbase key key-1')
    expect(wrapper.text()).not.toContain('MADEUP')
  })

  it('shows the note icon only on the account that has a note', () => {
    const noted = { ...cryptoAccount('w1', 'Sample exchange'), notes: 'Key expires in May' }
    useVaultStore().payload = cryptoPayload({ assets: [noted, cryptoAccount('w2', 'Sample wallet')] })
    wrapper = mount(CryptoConnections, { global: { stubs: { ...stubs, CryptoConnections: false } } })

    const rows = wrapper.findAll('[data-testid="crypto-account"]')
    expect(rows.map((row) => row.findAll('[aria-label^="Note: "]').map((b) => b.attributes('aria-label')))).toEqual([['Note: Sample exchange'], []])
  })

  it('shows an error when the connection is not complete', async () => {
    wrapper = mount(CryptoConnections, { global: { stubs: { ...stubs, CryptoConnections: false } } })
    await wrapper.find('input[aria-label="New crypto account name"]').setValue('Sample exchange')
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Add account')!
      .trigger('click')

    await wrapper.find('form').trigger('submit')

    expect(wrapper.find('[role="alert"]').text()).toContain('key name is required')
  })
})
