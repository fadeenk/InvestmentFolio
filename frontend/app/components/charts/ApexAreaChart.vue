<script setup lang="ts">
import { computed } from 'vue'
import { DATETIME_TICKS } from '~/utils/chartPalette'

const props = withDefaults(
  defineProps<{
    series: { name: string; data: { x: number; y: number }[]; color: string }[]
    height?: number
    /** False when a list beside the chart names the series: the legend scrolls inside the chart when it has many entries. */
    legend?: boolean
  }>(),
  { height: 260, legend: true },
)

// The x range (timestamps) the user drags or zooms to. Nothing listens unless a page asks.
const emit = defineEmits<{ rangeSelected: [range: { from: number; to: number }] }>()

type ZoomConfig = { xaxis?: { min?: unknown; max?: unknown } }

function emitRange(config: ZoomConfig): void {
  const min = config.xaxis?.min
  const max = config.xaxis?.max
  if (typeof min === 'number' && typeof max === 'number' && Number.isFinite(min) && Number.isFinite(max)) emit('rangeSelected', { from: min, to: max })
}

const options = computed(() => ({
  chart: {
    type: 'area' as const,
    zoom: { enabled: true, type: 'x' as const },
    events: {
      zoomed: (_chart: unknown, config: ZoomConfig) => emitRange(config),
      selection: (_chart: unknown, config: ZoomConfig) => emitRange(config),
    },
    toolbar: { show: true, tools: { download: true, selection: true, zoom: true, pan: true, reset: true } },
    background: 'transparent',
    foreColor: 'var(--color-text-muted, #6b7280)',
  },
  colors: props.series.map((s) => s.color),
  dataLabels: { enabled: false },
  stroke: { curve: 'smooth' as const, width: 2 },
  fill: { type: 'gradient', gradient: { shadeIntensity: 0.1, opacityFrom: 0.4, opacityTo: 0.1 } },
  // No fixed `format`: it would print a year tick as "Jan 01". Each tick takes the format of its unit.
  xaxis: { type: 'datetime' as const, labels: { datetimeFormatter: DATETIME_TICKS, style: { colors: 'var(--color-text-muted, #6b7280)' } } },
  yaxis: { labels: { formatter: (v: number) => `$${v.toLocaleString()}`, style: { colors: 'var(--color-text-muted, #6b7280)' } } },
  tooltip: { x: { format: 'MMM dd, yyyy' }, y: { formatter: (v: number) => `$${v.toLocaleString()}` }, theme: 'dark' as const },
  grid: { borderColor: 'var(--color-chart-grid, #e5e7eb)', strokeDashArray: 3 },
  legend: { show: props.legend, position: 'bottom' as const, labels: { colors: 'var(--color-text-muted, #6b7280)' } },
}))

const chartKey = computed(() => props.series.length)
</script>

<template>
  <div v-if="series.length > 0 && series.some((s) => s.data.length > 0)" class="w-full">
    <apexchart :key="chartKey" type="area" :height="height" :options="options" :series="series" />
  </div>
  <div v-else class="flex h-64 w-full items-center justify-center text-sm text-(--ui-text-muted)">No data available</div>
</template>
