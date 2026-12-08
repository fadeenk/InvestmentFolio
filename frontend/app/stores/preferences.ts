import { defineStore } from 'pinia'
import { ref } from 'vue'

/** Settings of this browser only. They are not saved in the vault file. */
export const usePreferencesStore = defineStore(
  'preferences',
  () => {
    const currency = ref<'USD' | 'EUR' | 'GBP'>('USD')
    /** Account filters and lists show closed accounts too. */
    const showClosedAccounts = ref(false)

    function setCurrency(newCurrency: 'USD' | 'EUR' | 'GBP') {
      currency.value = newCurrency
    }

    function setShowClosedAccounts(show: boolean) {
      showClosedAccounts.value = show
    }

    return { currency, setCurrency, showClosedAccounts, setShowClosedAccounts }
  },
  {
    persist: true,
  },
)
