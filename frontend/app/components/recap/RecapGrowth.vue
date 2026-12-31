<script setup lang="ts">
import type { GrowthLayout } from '~/utils/recapCharts'

withDefaults(defineProps<{ layout: GrowthLayout; active?: number }>(), { active: -1 })

const DIM = 0.45
const turned = (isRotated: boolean, x: number, y: number, size: number) => (isRotated ? `translate(${x + size * 0.35} ${y}) rotate(-90)` : undefined)
</script>

<template>
  <g>
    <rect
      v-if="layout.bars[active]"
      data-testid="active-year"
      :x="layout.bars[active]!.left"
      y="0"
      :width="layout.slot"
      :height="layout.height"
      fill="var(--ui-text)"
      opacity="0.08"
    />
    <g v-for="bar in layout.bars" :key="bar.year" data-testid="recap-bar" :data-year="bar.year">
      <path v-if="bar.path" :d="bar.path" :fill="bar.color" :opacity="bar.isChosen ? 1 : DIM" />
      <text
        :x="layout.valueStyle.isRotated ? 0 : bar.center"
        :y="layout.valueStyle.isRotated ? 0 : bar.labelY"
        :transform="turned(layout.valueStyle.isRotated, bar.center, bar.labelY, layout.valueStyle.size)"
        :text-anchor="!layout.valueStyle.isRotated ? 'middle' : bar.isLabelBelow ? 'end' : 'start'"
        :font-size="layout.valueStyle.size"
        class="font-mono"
        :class="bar.isChosen ? 'font-bold' : 'font-medium'"
        fill="var(--ui-text)"
      >
        {{ bar.label }}
      </text>
      <text
        :x="layout.yearStyle.isRotated ? 0 : bar.center"
        :y="layout.yearStyle.isRotated ? 0 : layout.yearY"
        :transform="turned(layout.yearStyle.isRotated, bar.center, layout.height - 4, layout.yearStyle.size)"
        :text-anchor="layout.yearStyle.isRotated ? 'start' : 'middle'"
        :font-size="layout.yearStyle.size"
        class="font-mono"
        :class="bar.isChosen ? 'font-bold' : 'font-medium'"
        :fill="bar.isChosen ? 'var(--ui-text)' : 'var(--ui-text-muted)'"
      >
        {{ bar.year }}
      </text>
    </g>
    <line x1="0" :x2="layout.width" :y1="layout.baseline" :y2="layout.baseline" stroke="var(--color-border-visible)" />
  </g>
</template>
