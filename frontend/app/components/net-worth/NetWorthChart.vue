<script setup lang="ts">
import { computed } from 'vue'
import { chartSeriesVar } from '~/utils/chartPalette'
import type { NetWorthPoint } from '~/utils/netWorth'

const props = defineProps<{
  points: NetWorthPoint[]
}>()

const emit = defineEmits<{ rangeSelected: [range: { from: number; to: number }] }>()

const series = computed(() => [
  { name: 'Net worth', data: props.points.map((p) => ({ x: new Date(p.date).getTime(), y: p.netWorth })), color: chartSeriesVar(0) },
  { name: 'Investable assets', data: props.points.map((p) => ({ x: new Date(p.date).getTime(), y: p.investable })), color: chartSeriesVar(1) },
])
</script>

<template>
  <div class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated)">
    <div class="border-b border-(--ui-border) px-3 py-2">
      <span class="text-xs font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Net worth over time</span>
    </div>
    <ApexAreaChart :series="points.length > 0 ? series : []" @range-selected="emit('rangeSelected', $event)" />
  </div>
</template>
