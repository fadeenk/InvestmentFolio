<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { formatCurrency } from '~/utils/format'
import { BASELINE, CHART_HEIGHT, layoutYearBars } from '~/utils/yearBars'
import type { YearBars } from '~/utils/yearBars'

const props = defineProps<{ data: YearBars; label: string }>()

const BOX_WIDTH = 224
const GAP = 8

const plot = ref<HTMLElement | null>(null)
const box = ref<HTMLElement | null>(null)
const { width } = useElementSize(plot)
const layout = computed(() => layoutYearBars(props.data, width.value))
const hasData = computed(() => props.data.years.some((year) => year.total > 0))

const openIndex = ref(-1)
const openYear = computed(() => layout.value.years[openIndex.value] ?? null)
const close = () => (openIndex.value = -1)
watch(() => props.data, close)
onClickOutside(plot, close)

/** A narrower chart has the box of every year below the bars. Beside its year, the box would cover most of the other years. */
const isNarrow = computed(() => width.value < 2 * (BOX_WIDTH + GAP))

/** Beside the year when there is space, or else below the bars, so the box does not cover the year that it is about. */
const place = computed(() => {
  if (!openYear.value) return { left: 0, top: 0 }
  const { left, center } = openYear.value
  const right = left + layout.value.slot
  if (!isNarrow.value && left - GAP - BOX_WIDTH >= 0) return { left: left - GAP - BOX_WIDTH, top: GAP }
  if (!isNarrow.value && right + GAP + BOX_WIDTH <= width.value) return { left: right + GAP, top: GAP }
  return { left: Math.max(0, Math.min(center - BOX_WIDTH / 2, width.value - BOX_WIDTH)), top: CHART_HEIGHT }
})

/** Moves the box up or down, so that all of it is in the part of the page that shows. */
const shift = ref(0)
watch(
  place,
  async () => {
    shift.value = 0
    await nextTick()
    if (!box.value) return
    let column: Element | null = box.value.parentElement
    while (column && !/auto|scroll/.test(getComputedStyle(column).overflowY)) column = column.parentElement
    const visible = (column ?? document.documentElement).getBoundingClientRect()
    const { top, bottom } = box.value.getBoundingClientRect()
    if (bottom > visible.bottom - GAP) shift.value = Math.max(visible.bottom - GAP - bottom, visible.top + GAP - top)
    else if (top < visible.top + GAP) shift.value = visible.top + GAP - top
  },
  { flush: 'post' },
)

function openAt(event: PointerEvent | MouseEvent): void {
  const { slot, left, right, years } = layout.value
  const x = event.clientX - plot.value!.getBoundingClientRect().left
  openIndex.value = x < left || x > right ? -1 : Math.min(years.length - 1, Math.floor((x - left) / slot))
}

function onKey(event: KeyboardEvent): void {
  const last = props.data.years.length - 1
  const now = openIndex.value
  const next = {
    ArrowLeft: now < 0 ? last : Math.max(0, now - 1),
    ArrowRight: now < 0 ? 0 : Math.min(last, now + 1),
    Home: 0,
    End: last,
    Escape: -1,
  }[event.key]
  if (next === undefined) return
  event.preventDefault()
  openIndex.value = next
}
</script>

<template>
  <div v-if="hasData" class="px-3 pt-3 pb-3">
    <!-- The SVG is absolute, so its width never keeps the card wide after the window gets narrower. -->
    <div
      ref="plot"
      class="relative cursor-default rounded-sm outline-offset-2 focus-visible:outline-2 focus-visible:outline-(--ui-primary)"
      :style="{ height: `${CHART_HEIGHT}px` }"
      tabindex="0"
      role="group"
      :aria-label="`${label}. Press the left or right arrow key to read a year.`"
      @pointermove="($event.pointerType === 'mouse' || $event.pointerType === 'pen') && openAt($event)"
      @pointerleave="$event.pointerType !== 'touch' && close()"
      @click="openAt"
      @keydown="onKey"
      @blur="close"
    >
      <svg class="absolute top-0 left-0 text-[11px]" :width="width" :height="CHART_HEIGHT" aria-hidden="true">
        <g v-for="tick in layout.ticks" :key="tick.y">
          <line :x1="layout.left" :x2="layout.right" :y1="tick.y" :y2="tick.y" stroke="var(--color-chart-grid)" />
          <text :x="layout.left - 6" :y="tick.y + 4" text-anchor="end" fill="var(--ui-text-muted)">{{ tick.label }}</text>
        </g>
        <rect
          v-if="openYear"
          data-testid="open-year"
          :x="openYear.left"
          y="0"
          :width="layout.slot"
          :height="CHART_HEIGHT"
          fill="color-mix(in srgb, var(--ui-text) 8%, transparent)"
        />
        <g v-for="year in layout.years" :key="year.year" data-testid="year" :data-year="year.year">
          <path v-for="shape in year.shapes" :key="shape.color" :d="shape.path" :fill="shape.color" />
          <text v-if="year.totalLabel" :x="year.center" :y="year.totalLabel.y" text-anchor="middle" fill="var(--ui-text)">{{ year.totalLabel.text }}</text>
          <text v-if="year.hasYearLabel" :x="year.center" :y="BASELINE + 18" text-anchor="middle" fill="var(--ui-text-muted)">{{ year.year }}</text>
        </g>
      </svg>
      <div aria-live="polite">
        <div
          v-if="openYear"
          ref="box"
          data-testid="year-box"
          class="pointer-events-none absolute z-10 rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-2 text-xs shadow-lg"
          :style="{ width: `${BOX_WIDTH}px`, left: `${place.left}px`, top: `${place.top + shift}px` }"
        >
          <p class="flex justify-between gap-3 font-semibold">
            <span>{{ openYear.year }}</span>
            <span class="tabular-nums">{{ formatCurrency(openYear.total) }}</span>
          </p>
          <ul v-for="(lines, g) in openYear.box.filter((group) => group.length > 0)" :key="g" class="mt-1 border-t border-(--ui-border) pt-1">
            <li v-for="(line, i) in lines" :key="i" class="flex items-center gap-1.5 leading-[1.125rem]">
              <span v-if="line.color" class="h-2 w-2 shrink-0 rounded-full" :style="{ backgroundColor: line.color }" aria-hidden="true" />
              <span class="min-w-0 truncate text-(--ui-text-muted)">{{ line.label }}</span>
              <span class="ml-auto shrink-0 pl-2 tabular-nums">{{ formatCurrency(line.amount) }}</span>
            </li>
          </ul>
        </div>
      </div>
    </div>
    <ul v-if="data.series.length > 1" class="mt-1 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-(--ui-text-muted)" data-testid="year-bars-legend">
      <li v-for="(line, i) in data.series" :key="i" class="flex min-w-0 items-center gap-1.5">
        <span class="h-2 w-2 shrink-0 rounded-full" :style="{ backgroundColor: line.color }" aria-hidden="true" />
        <span class="truncate">{{ line.label }}</span>
      </li>
    </ul>
  </div>
  <div v-else class="flex h-64 w-full items-center justify-center text-sm text-(--ui-text-muted)">No data available</div>
</template>
