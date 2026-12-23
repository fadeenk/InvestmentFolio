<script setup lang="ts">
import type { TimeRange } from '~/types/enums'

defineProps<{
  accountItems: { label: string; value: string }[]
  closedAccountCount: number
  selectedTimeRange: TimeRange
  timeRangeOptions: TimeRange[]
}>()

const selectedAccount = defineModel<string>('selectedAccount', { required: true })
const showClosed = defineModel<boolean>('showClosed', { required: true })

const emit = defineEmits<{
  selectRange: [range: TimeRange]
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
  </div>
</template>
