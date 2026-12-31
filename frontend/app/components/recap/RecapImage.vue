<script setup lang="ts">
import { computed, ref } from 'vue'
import { formatGrowth } from '~/utils/recap'
import type { Recap } from '~/utils/recap'
import { layoutGrowth, layoutLine, layoutOwned, recapTitles } from '~/utils/recapCharts'
import type { RecapPart } from '~/utils/recapCharts'

const props = defineProps<{ recap: Recap; part: RecapPart | 'all' }>()

const WIDTH = 540
const FULL_HEIGHT = 675
const PAD = 30
const HEADER = 74
const TITLE = 26
const SECTION_GAP = 22

const svg = ref<SVGSVGElement | null>(null)
defineExpose({ svg })

const isFull = computed(() => props.part === 'all')
const titles = computed(() => recapTitles(props.recap))
const charts = computed(() => {
  const inner = WIDTH - 2 * PAD
  const growth = layoutGrowth(props.recap.years, props.recap.year, inner, isFull.value ? 166 : 240)
  const year = layoutLine(props.recap, inner, isFull.value ? 108 : 200)
  const used = PAD + HEADER + 3 * TITLE + 2 * SECTION_GAP + growth.height + year.height + PAD
  return { growth, year, owned: layoutOwned(props.recap.owned, inner, isFull.value ? FULL_HEIGHT - used : undefined) }
})

const sections = computed(() => {
  const parts: RecapPart[] = props.part === 'all' ? ['growth', 'year', 'owned'] : [props.part]
  let y = PAD + (isFull.value ? HEADER : 0)
  return parts.map((part) => {
    const section = { part, y, title: titles.value[part] }
    y += TITLE + charts.value[part].height + SECTION_GAP
    return section
  })
})
const height = computed(() => (props.part === 'all' ? FULL_HEIGHT : Math.ceil(2 * PAD + TITLE + charts.value[props.part].height)))
</script>

<template>
  <svg ref="svg" :width="WIDTH" :height="height">
    <rect x="0" y="0" :width="WIDTH" :height="height" fill="var(--ui-bg-elevated)" />
    <g v-if="isFull">
      <text :x="PAD" :y="PAD + 28" font-size="36" class="font-mono font-bold" fill="var(--ui-text)">{{ recap.year }}</text>
      <text :x="PAD" :y="PAD + 55" font-size="18" class="font-sans font-semibold" fill="var(--ui-text)">Net worth growth</text>
      <text :x="PAD + 156" :y="PAD + 55" font-size="18" class="font-mono font-bold" fill="var(--ui-text)">{{ formatGrowth(recap.growthPct) }}</text>
    </g>
    <g v-for="section in sections" :key="section.part" :transform="`translate(${PAD} ${section.y})`">
      <text x="0" y="12" font-size="14" class="font-sans font-semibold" fill="var(--ui-text)">{{ section.title }}</text>
      <g :transform="`translate(0 ${TITLE})`">
        <RecapGrowth v-if="section.part === 'growth'" :layout="charts.growth" />
        <RecapLine v-else-if="section.part === 'year'" :layout="charts.year" />
        <RecapOwned v-else :layout="charts.owned" />
      </g>
    </g>
  </svg>
</template>
