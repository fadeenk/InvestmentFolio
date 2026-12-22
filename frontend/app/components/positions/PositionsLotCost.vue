<script setup lang="ts">
import { computed, ref } from 'vue'
import { useDataStore } from '~/stores/data.store'
import { useUiStore } from '~/stores/ui'
import { localDate } from '~/utils/netWorth'
import { isSecurityTransfer } from '~/utils/stockLedger'
import { parseValueInput } from '~/utils/valueInput'

/** The record that opened the lot. A lot from a purchase has its cost already, so nothing shows for it. */
const props = defineProps<{ transactionId: string }>()

const dataStore = useDataStore()
const ui = useUiStore()

const transfer = computed(() => dataStore.allTransactions.find((tx) => tx.id === props.transactionId && isSecurityTransfer(tx)))
const isTyped = computed(() => (transfer.value?.securityTransfer?.costBasis ?? null) !== null)
const quantity = computed(() => Math.abs(transfer.value?.quantity ?? 0))
const arrivedOn = computed(() => (transfer.value ? localDate(transfer.value.date, '') : ''))

const isOpen = ref(false)
const cost = ref('')
const acquiredOn = ref('')
const error = ref<string | null>(null)

function open(): void {
  const saved = transfer.value?.securityTransfer
  cost.value = saved?.costBasis === null || saved?.costBasis === undefined ? '' : String(saved.costBasis)
  acquiredOn.value = saved?.acquiredOn ?? ''
  error.value = null
  isOpen.value = true
}

function save(): void {
  const parsed = parseValueInput(String(cost.value), null)
  if (parsed.status === 'error') {
    error.value = parsed.reason
    return
  }
  try {
    dataStore.setTransferCost(props.transactionId, parsed.status === 'ok' ? parsed.value : null, acquiredOn.value || null)
    isOpen.value = false
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'The cost was not saved.'
  }
}
</script>

<template>
  <div v-if="transfer" data-testid="lot-cost" class="text-left">
    <UButton v-if="!isOpen" :label="isTyped ? 'Edit cost' : 'Add cost'" size="xs" color="neutral" variant="outline" @click="open" />
    <form v-else class="flex min-w-56 flex-col gap-2 py-1" @submit.prevent="save">
      <p class="text-xs text-(--ui-text-muted)">All {{ formatNumber(quantity) }} {{ transfer.symbol }} that arrived on {{ ui.formatDate(arrivedOn) }}.</p>
      <label class="text-xs text-(--ui-text)">
        Total cost (USD)
        <UInput v-model="cost" inputmode="decimal" placeholder="1500.00" size="xs" variant="outline" color="neutral" class="mt-1 w-full" />
      </label>
      <label class="text-xs text-(--ui-text)">
        Purchase date
        <UInput v-model="acquiredOn" type="date" :max="arrivedOn" size="xs" variant="outline" color="neutral" class="mt-1 w-full" />
      </label>
      <p v-if="error" class="text-xs text-[var(--color-signal-red)]" role="alert">{{ error }}</p>
      <div class="flex gap-2">
        <UButton type="submit" label="Save cost" size="xs" color="primary" />
        <UButton label="Cancel" size="xs" color="neutral" variant="ghost" @click="isOpen = false" />
      </div>
    </form>
  </div>
</template>
