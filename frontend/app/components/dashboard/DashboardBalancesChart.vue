<script setup lang="ts">
import { computed } from 'vue'
import type { Account } from '~/types/vault'
import { cutoffDate } from '~/stores/data.store'
import type { TimeRange } from '~/types/enums'
import { chartSeriesVar } from '~/utils/chartPalette'

const props = defineProps<{
  accounts: Account[]
  timeRange: TimeRange
}>()

const chartSeries = computed<{ name: string; data: { x: number; y: number }[]; color: string }[]>(() => {
  const cutoff = cutoffDate(props.timeRange)
  return props.accounts.map((account, i) => {
    const history = account.balanceHistory ?? []
    return {
      name: account.displayName,
      data: history.filter((bp) => bp.date >= cutoff).map((bp) => ({ x: new Date(bp.date).getTime(), y: bp.balance })),
      color: chartSeriesVar(i),
    }
  })
})
const namedSeries = computed(() => chartSeries.value.filter((line) => line.data.length > 0))
</script>

<template>
  <div class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated)">
    <div class="border-b border-(--ui-border) px-3 py-2">
      <span class="text-xs font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Account balances</span>
    </div>
    <ApexAreaChart :series="chartSeries" :legend="false" />
    <ul class="flex flex-wrap justify-center gap-x-4 gap-y-1 px-3 pb-3 text-xs text-(--ui-text-muted)" data-testid="balances-legend">
      <li v-for="line in namedSeries" :key="line.name" class="flex min-w-0 items-center gap-1.5">
        <span class="h-2 w-2 shrink-0 rounded-full" :style="{ backgroundColor: line.color }" aria-hidden="true" />
        <span class="truncate">{{ line.name }}</span>
      </li>
    </ul>
  </div>
</template>
