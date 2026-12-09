import { computed, watch } from 'vue'
import type { Ref } from 'vue'
import { useDataStore } from '~/stores/data.store'
import { usePreferencesStore } from '~/stores/preferences'
import { isAccountClosed, shownAccounts } from '~/utils/accounts'
import { todayISO } from '~/utils/netWorth'

/** The value of the "All accounts" item in an account filter. */
export const ALL_ACCOUNTS = 'ALL'

/**
 * The accounts that the account filters and lists show, with the "Show closed accounts" choice.
 * When closed accounts are hidden and the selected account is closed, the filter goes back to all accounts.
 * `selection` (an account id, or null for all accounts) keeps a page's own choice; without it the filter uses
 * the account that the Dashboard and Positions share.
 */
export function useAccountFilter(selection?: Ref<string | null>) {
  const dataStore = useDataStore()
  const preferences = usePreferencesStore()
  const selectedId = computed({
    get: () => (selection ? selection.value : dataStore.selectedAccountId),
    set: (id: string | null) => {
      if (selection) selection.value = id
      else dataStore.selectAccount(id)
    },
  })

  const showClosed = computed({
    get: () => preferences.showClosedAccounts,
    set: (show: boolean) => preferences.setShowClosedAccounts(show),
  })

  const accounts = computed(() => shownAccounts(dataStore.allAccounts, showClosed.value, todayISO()))
  const closedCount = computed(() => dataStore.allAccounts.filter((a) => isAccountClosed(a, todayISO())).length)

  const items = computed(() => [{ label: 'All accounts', value: ALL_ACCOUNTS }, ...accounts.value.map((a) => ({ label: a.displayName, value: a.id }))])

  const selected = computed({
    get: () => selectedId.value ?? ALL_ACCOUNTS,
    set: (value: string) => {
      selectedId.value = value === ALL_ACCOUNTS ? null : value
    },
  })

  watch(
    [accounts, selectedId],
    ([shown, id]) => {
      if (id !== null && !shown.some((a) => a.id === id)) selectedId.value = null
    },
    { immediate: true },
  )

  return { showClosed, accounts, closedCount, items, selected }
}
