<script setup lang="ts">
import type { LineLayout } from '~/utils/recapCharts'

withDefaults(defineProps<{ layout: LineLayout; active?: number }>(), { active: -1 })
</script>

<template>
  <g>
    <line x1="0" :x2="layout.right" :y1="layout.baseline" :y2="layout.baseline" stroke="var(--color-border-visible)" />
    <text
      v-for="month in layout.months"
      :key="month.label"
      :x="month.x"
      :y="layout.height - 4"
      font-size="12"
      class="font-mono font-medium"
      fill="var(--ui-text-muted)"
    >
      {{ month.label }}
    </text>
    <g v-if="layout.end">
      <path data-testid="recap-line" :d="layout.path" fill="none" :stroke="layout.color" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
      <g v-if="layout.stops[active]">
        <line :x1="layout.stops[active]!.x" :x2="layout.stops[active]!.x" y1="0" :y2="layout.height - 20" stroke="var(--color-border-visible)" />
        <circle :cx="layout.stops[active]!.x" :cy="layout.stops[active]!.y" r="4" :fill="layout.color" stroke="var(--ui-bg-elevated)" stroke-width="2" />
      </g>
      <circle :cx="layout.end.x" :cy="layout.end.y" r="5" :fill="layout.color" stroke="var(--ui-bg-elevated)" stroke-width="2" />
      <text :x="layout.end.x + 11" :y="layout.end.y + 5" font-size="14" class="font-mono font-bold" fill="var(--ui-text)">{{ layout.end.label }}</text>
    </g>
    <text v-else x="0" :y="layout.baseline - 12" font-size="12" class="font-sans" fill="var(--ui-text-muted)">No percentage for this year</text>
  </g>
</template>
