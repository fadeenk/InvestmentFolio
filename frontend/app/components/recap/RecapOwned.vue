<script setup lang="ts">
import type { OwnedLayout } from '~/utils/recapCharts'

const props = withDefaults(defineProps<{ layout: OwnedLayout; active?: number }>(), { active: -1 })

const opacityOf = (index: number): number => (props.active < 0 || props.active === index ? 1 : 0.35)
</script>

<template>
  <g>
    <g v-for="(row, i) in layout.rows" :key="row.key" data-testid="recap-group" :data-group="row.key" :opacity="opacityOf(i)">
      <path :d="row.path" :fill="row.color" stroke="var(--ui-bg-elevated)" stroke-width="2" stroke-linejoin="round" />
      <rect :x="layout.listLeft" :y="row.y - 5" width="10" height="10" rx="2" :fill="row.color" />
      <text :x="layout.listLeft + 18" :y="row.y + 4.5" font-size="13" class="font-sans font-medium" fill="var(--ui-text)">{{ row.label }}</text>
      <text :x="layout.width - 2" :y="row.y + 4.5" text-anchor="end" font-size="13" class="font-mono font-bold" fill="var(--ui-text)">{{ row.value }}</text>
    </g>
    <text v-if="layout.rows.length === 0" x="0" :y="layout.height / 2" font-size="12" class="font-sans" fill="var(--ui-text-muted)">
      Nothing to show for this year
    </text>
  </g>
</template>
