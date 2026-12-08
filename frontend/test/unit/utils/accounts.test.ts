import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { ALL_ACCOUNTS, useAccountFilter } from '~/composables/useAccountFilter'
import { useDataStore } from '~/stores/data.store'
import { usePreferencesStore } from '~/stores/preferences'
import { useVaultStore } from '~/stores/vault.store'
import { VaultStatus } from '~/types/vault'
import { isAccountClosed, shownAccounts } from '~/utils/accounts'
import { addDays, todayISO } from '~/utils/netWorth'
import { cryptoAccount, cryptoPayload } from '../../helpers/crypto'

const TODAY = '2026-06-15'

describe('isAccountClosed', () => {
  it('counts an account as closed on and after its closed date', () => {
    expect(isAccountClosed({ closedOn: null }, TODAY)).toBe(false)
    expect(isAccountClosed({ closedOn: '2026-06-16' }, TODAY)).toBe(false)
    expect(isAccountClosed({ closedOn: TODAY }, TODAY)).toBe(true)
    expect(isAccountClosed({ closedOn: '2020-01-01' }, TODAY)).toBe(true)
  })
})

describe('shownAccounts', () => {
  const open = { id: 'a', closedOn: null }
  const closed = { id: 'b', closedOn: '2020-01-01' }
  const closesLater = { id: 'c', closedOn: '2030-01-01' }

  it('hides closed accounts and keeps the order of the rest', () => {
    expect(shownAccounts([closed, open, closesLater], false, TODAY)).toEqual([open, closesLater])
  })

  it('shows every account when closed ones are shown', () => {
    expect(shownAccounts([closed, open], true, TODAY)).toEqual([closed, open])
  })
})

describe('useAccountFilter', () => {
  function setup() {
    setActivePinia(createPinia())
    const vault = useVaultStore()
    const closed = { ...cryptoAccount('w2', 'Sample closed wallet'), closedOn: addDays(todayISO(), -10) }
    vault.payload = cryptoPayload({ assets: [cryptoAccount('w1', 'Sample open wallet'), closed] })
    vault.status = VaultStatus.UNLOCKED
    return { data: useDataStore(), preferences: usePreferencesStore(), filter: useAccountFilter() }
  }

  it('lists open accounts only, and counts the closed ones', () => {
    const { filter } = setup()

    expect(filter.items.value.map((i) => i.label)).toEqual(['All accounts', 'Sample open wallet'])
    expect(filter.closedCount.value).toBe(1)
  })

  it('lists closed accounts when the user shows them', () => {
    const { filter } = setup()
    filter.showClosed.value = true

    expect(filter.items.value.map((i) => i.value)).toEqual([ALL_ACCOUNTS, 'w1', 'w2'])
  })

  it('goes back to all accounts when the selected account is hidden', async () => {
    const { filter, data } = setup()
    filter.showClosed.value = true
    filter.selected.value = 'w2'
    expect(data.selectedAccountId).toBe('w2')

    filter.showClosed.value = false
    await nextTick()

    expect(data.selectedAccountId).toBeNull()
    expect(filter.selected.value).toBe(ALL_ACCOUNTS)
  })

  it('keeps an open account selected when closed accounts are hidden', async () => {
    const { filter, data } = setup()
    filter.showClosed.value = true
    filter.selected.value = 'w1'

    filter.showClosed.value = false
    await nextTick()

    expect(data.selectedAccountId).toBe('w1')
  })

  it('does not keep a hidden account that another page selected', async () => {
    const { filter, data } = setup()
    data.selectAccount('w2')
    await nextTick()

    expect(filter.selected.value).toBe(ALL_ACCOUNTS)
  })
})
