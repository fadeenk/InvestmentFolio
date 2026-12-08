<script setup lang="ts">
import type { TimeRange } from '~/types/enums'

defineProps<{
  accountItems: { label: string; value: string }[]
  closedAccountCount: number
  selectedTimeRange: TimeRange
  timeRangeOptions: TimeRange[]
  isSyncing: boolean
  syncStatus: string
  lastError: string | null
}>()

const selectedAccount = defineModel<string>('selectedAccount', { required: true })
const showClosed = defineModel<boolean>('showClosed', { required: true })

const emit = defineEmits<{
  selectRange: [range: TimeRange]
  refresh: []
}>()
</script>

<template>
  <div data-testid="account-filter-bar" class="flex flex-wrap items-center gap-3 rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-2">
    <!-- Account pills -->
    <AccountFilter v-model:selected="selectedAccount" v-model:show-closed="showClosed" :items="accountItems" :closed-count="closedAccountCount" />

    <span class="h-4 w-px bg-(--ui-border)" />

    <!-- Range segmented control -->
    <div class="flex flex-wrap items-center gap-1.5">
      <span class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">Range</span>
      <UButton
        v-for="option in timeRangeOptions"
        :key="option"
        :label="option"
        size="xs"
        :color="selectedTimeRange === option ? 'primary' : 'neutral'"
        :variant="selectedTimeRange === option ? 'solid' : 'ghost'"
        @click="emit('selectRange', option)"
      />
    </div>

    <div class="ml-auto flex items-center gap-2">
      <UButton
        icon="i-lucide-refresh-cw"
        size="xs"
        color="neutral"
        variant="ghost"
        aria-label="Refresh market data"
        :loading="isSyncing"
        :disabled="isSyncing"
        @click="emit('refresh')"
      />
      <span v-if="lastError" class="text-2xs text-[var(--color-signal-red)]" role="alert">{{ lastError }}</span>
      <span v-if="syncStatus === 'SUCCESS' && !isSyncing" class="text-2xs text-[var(--color-accent-text)]">Updated</span>
    </div>
  </div>
</template>
