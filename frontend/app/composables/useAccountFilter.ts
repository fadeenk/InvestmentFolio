import { computed, watch } from 'vue'
import { useDataStore } from '~/stores/data.store'
import { usePreferencesStore } from '~/stores/preferences'
import { isAccountClosed, shownAccounts } from '~/utils/accounts'
import { todayISO } from '~/utils/netWorth'

/** The value of the "All accounts" item in an account filter. */
export const ALL_ACCOUNTS = 'ALL'

/**
 * The accounts that the account filters and lists show, with the "Show closed accounts" choice.
 * When closed accounts are hidden and the selected account is closed, the filter goes back to all accounts.
 */
export function useAccountFilter() {
  const dataStore = useDataStore()
  const preferences = usePreferencesStore()

  const showClosed = computed({
    get: () => preferences.showClosedAccounts,
    set: (show: boolean) => preferences.setShowClosedAccounts(show),
  })

  const accounts = computed(() => shownAccounts(dataStore.allAccounts, showClosed.value, todayISO()))
  const closedCount = computed(() => dataStore.allAccounts.filter((a) => isAccountClosed(a, todayISO())).length)

  const items = computed(() => [{ label: 'All accounts', value: ALL_ACCOUNTS }, ...accounts.value.map((a) => ({ label: a.displayName, value: a.id }))])

  const selected = computed({
    get: () => dataStore.selectedAccountId ?? ALL_ACCOUNTS,
    set: (value: string) => dataStore.selectAccount(value === ALL_ACCOUNTS ? null : value),
  })

  watch(
    [accounts, () => dataStore.selectedAccountId],
    ([shown, id]) => {
      if (id !== null && !shown.some((a) => a.id === id)) dataStore.selectAccount(null)
    },
    { immediate: true },
  )

  return { showClosed, accounts, closedCount, items, selected }
}
