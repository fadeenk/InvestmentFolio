<script setup lang="ts" generic="T extends ChartLayout">
import { computed, ref, watch } from 'vue'
import type { ChartLayout } from '~/utils/recapCharts'

const props = defineProps<{
  title: string
  stopName: string
  sentences: string[]
  layoutFor: (width: number) => T
  isBusy: boolean
}>()
const emit = defineEmits<{ save: [] }>()

const BOX_WIDTH = 160
const BOX_HEIGHT = 48
const GAP = 12

const plot = ref<HTMLElement | null>(null)
const { width } = useElementSize(plot)
const layout = computed(() => props.layoutFor(Math.max(1, width.value)))

const active = ref(-1)
const stop = computed(() => layout.value.stops[active.value] ?? null)
const close = () => (active.value = -1)
watch(() => props.layoutFor, close)
onClickOutside(plot, close)

const place = computed(() => {
  if (!stop.value) return {}
  const { x, y } = stop.value
  const above = y - GAP - BOX_HEIGHT
  return {
    width: `${BOX_WIDTH}px`,
    left: `${Math.max(0, Math.min(x - BOX_WIDTH / 2, width.value - BOX_WIDTH))}px`,
    top: `${above >= 0 ? above : y + GAP}px`,
  }
})

function openAt(event: PointerEvent | MouseEvent): void {
  if (layout.value.stops.length === 0) return
  const { left, top } = plot.value!.getBoundingClientRect()
  active.value = layout.value.indexAt(event.clientX - left, event.clientY - top)
}

function onKey(event: KeyboardEvent): void {
  const last = layout.value.stops.length - 1
  if (last < 0) return
  const now = active.value
  const before = now < 0 ? last : Math.max(0, now - 1)
  const after = now < 0 ? 0 : Math.min(last, now + 1)
  const next = { ArrowLeft: before, ArrowUp: before, ArrowRight: after, ArrowDown: after, Home: 0, End: last, Escape: -1 }[event.key]
  if (next === undefined) return
  event.preventDefault()
  active.value = next
}
</script>

<template>
  <section>
    <div class="flex items-center justify-between gap-2">
      <h3 class="text-sm font-semibold text-(--ui-text)">{{ title }}</h3>
      <UButton
        icon="i-lucide-image-down"
        size="xs"
        color="neutral"
        variant="ghost"
        :disabled="isBusy"
        :aria-label="`Save an image of this chart: ${title}`"
        @click="emit('save')"
      />
    </div>
    <div
      ref="plot"
      class="relative mt-2 cursor-default rounded-sm outline-offset-2 focus-visible:outline-2 focus-visible:outline-(--ui-primary)"
      :style="{ height: `${layout.height}px` }"
      tabindex="0"
      role="group"
      :aria-label="`${title}. Press the left or right arrow key to read ${stopName}.`"
      @pointermove="($event.pointerType === 'mouse' || $event.pointerType === 'pen') && openAt($event)"
      @pointerleave="$event.pointerType !== 'touch' && close()"
      @click="openAt"
      @keydown="onKey"
      @blur="close"
    >
      <svg v-if="width > 0" class="absolute top-0 left-0" :width="width" :height="layout.height" aria-hidden="true">
        <slot :layout="layout" :active="active" />
      </svg>
      <ul class="sr-only">
        <li v-for="sentence in sentences" :key="sentence">{{ sentence }}</li>
      </ul>
      <div aria-live="polite">
        <div
          v-if="stop"
          data-testid="recap-box"
          class="pointer-events-none absolute z-10 rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-1.5 text-xs"
          :style="place"
        >
          <p class="font-mono font-bold text-(--ui-text)">{{ stop.value }}</p>
          <p class="truncate text-(--ui-text-muted)">{{ stop.title }}</p>
        </div>
      </div>
    </div>
  </section>
</template>
