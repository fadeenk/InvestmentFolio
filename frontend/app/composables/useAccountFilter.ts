import { computed, watch } from 'vue'
import type { Ref } from 'vue'
import type { AssetKind } from '~/types/enums'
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
 * the account that the Investments page and Positions share. `kinds` limits the list to those account kinds.
 */
export function useAccountFilter(selection?: Ref<string | null>, options: { kinds?: readonly AssetKind[] } = {}) {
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

  const ofKinds = computed(() => (options.kinds ? dataStore.allAccounts.filter((a) => options.kinds!.includes(a.kind)) : dataStore.allAccounts))
  const accounts = computed(() => shownAccounts(ofKinds.value, showClosed.value, todayISO()))
  const closedCount = computed(() => ofKinds.value.filter((a) => isAccountClosed(a, todayISO())).length)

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
