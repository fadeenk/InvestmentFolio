<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { todayISO } from '~/utils/netWorth'
import { PRESETS, formatChangeCurrency, formatChangePercent, shortDate } from '~/utils/netWorthChange'
import type { NetWorthChange, PresetKey } from '~/utils/netWorthChange'

const props = defineProps<{
  change: NetWorthChange
  /** The chip that is on, or `custom` for dates picked on the chart. */
  preset: PresetKey | 'custom'
  /** True when the figures above are after tax: this strip is always market value. */
  afterTaxView?: boolean
}>()

const emit = defineEmits<{ select: [key: PresetKey]; reset: [] }>()

const isCustom = computed(() => props.preset === 'custom')
const hasRange = computed(() => props.change.status !== 'no-data')

// The tip goes away for good once the user has picked dates on the chart.
const usedChart = ref(false)
watch(isCustom, (custom) => {
  if (custom) usedChart.value = true
})

const datesLabel = computed(() => {
  const { from, to } = props.change
  const thisYear = todayISO().slice(0, 4)
  const withYear = from.slice(0, 4) !== to.slice(0, 4) || to.slice(0, 4) !== thisYear
  return `${shortDate(to, withYear)} vs ${shortDate(from, withYear)}`
})

const figures = computed(() => [
  { id: 'net-worth', label: 'Net worth', delta: props.change.netWorth },
  { id: 'investable', label: 'Investable assets', delta: props.change.investable },
])

const startNote = computed(() => {
  const { earliest, startedBeforeData } = props.change
  if (!startedBeforeData || earliest === null) return ''
  return `No values before ${shortDate(earliest, true)}, so this range starts there.`
})

const oneDateNote = computed(() => (props.change.earliest ? `Values start on ${shortDate(props.change.earliest, true)}. There is nothing to compare yet.` : ''))
</script>

<template>
  <section aria-labelledby="change-heading" data-testid="change-strip" class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated)">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-(--ui-border) px-3 py-2">
      <h2 id="change-heading" class="text-2xs font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Change</h2>
      <div v-if="hasRange" role="group" aria-label="Change range" class="flex flex-wrap gap-1">
        <UButton
          v-for="p in PRESETS"
          :key="p.key"
          :label="p.label"
          size="xs"
          color="neutral"
          :variant="preset === p.key ? 'solid' : 'outline'"
          :aria-pressed="preset === p.key"
          :data-testid="`change-chip-${p.key}`"
          @click="emit('select', p.key)"
        />
        <span
          v-if="isCustom"
          data-testid="change-chip-custom"
          class="rounded-sm border border-(--ui-border-inverted) bg-(--ui-bg-inverted) px-2 py-1 text-xs font-medium text-(--ui-text-inverted)"
          >Custom</span
        >
      </div>
      <UButton v-if="isCustom" label="Reset" size="xs" color="neutral" variant="ghost" data-testid="change-reset" @click="emit('reset')" />
      <span v-if="change.status === 'ok'" data-testid="change-dates" class="ml-auto text-xs font-[var(--font-mono)] text-(--ui-text)">{{ datesLabel }}</span>
    </div>

    <p v-if="hasRange && !usedChart && !isCustom" data-testid="change-hint" class="text-2xs border-b border-(--ui-border) px-3 py-1.5 text-(--ui-text-muted)">
      Drag on the chart to pick your own dates.
    </p>

    <div aria-live="polite">
      <p v-if="change.status === 'no-data'" data-testid="change-empty" class="px-3 py-3 text-xs text-(--ui-text-muted)">
        No values yet. Add values with Update balances to see how your net worth changes.
      </p>

      <p v-else-if="change.status === 'one-date'" data-testid="change-one-date" class="px-3 py-3 text-xs text-(--ui-text-muted)">{{ oneDateNote }}</p>

      <template v-else>
        <p v-if="startNote" data-testid="change-start-note" class="px-3 pt-2 text-xs text-(--ui-text-muted)">{{ startNote }}</p>
        <p v-if="afterTaxView" class="px-3 pt-2 text-xs text-(--ui-text-muted)">This strip shows market value, before tax, like the chart.</p>

        <div class="grid divide-y divide-(--ui-border) md:grid-cols-[auto_auto_1fr] md:divide-x md:divide-y-0">
          <div v-for="f in figures" :key="f.id" :data-testid="`change-${f.id}`" class="flex flex-col justify-center gap-0.5 px-4 py-3 md:min-w-52">
            <span class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">{{ f.label }}</span>
            <span class="text-base font-[var(--font-mono)] font-bold" :class="signClass(f.delta.change)">
              {{ formatChangeCurrency(f.delta.change) }}
              <span class="text-2xs font-medium">({{ formatChangePercent(f.delta.pct) }})</span>
            </span>
            <span class="text-2xs font-[var(--font-mono)] text-(--ui-text-muted)"
              >{{ formatCurrency(f.delta.before) }} to {{ formatCurrency(f.delta.after) }}</span
            >
          </div>

          <div class="px-4 py-3" data-testid="change-movers">
            <span class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">What moved it</span>
            <p v-if="change.movers.length === 0" class="mt-1 text-xs text-(--ui-text-muted)">Nothing changed in this range.</p>
            <ul v-else class="mt-1 divide-y divide-(--ui-border)/60">
              <li v-for="m in change.movers" :key="m.key" class="flex items-baseline justify-between gap-3 py-1 text-xs">
                <span class="min-w-0">
                  <span class="font-medium text-(--ui-text)">{{ m.name }}</span>
                  <span class="text-2xs text-(--ui-text-muted)"> &middot; {{ m.kindLabel }}</span>
                </span>
                <span class="shrink-0 font-[var(--font-mono)]" :class="signClass(m.effect)">{{ formatChangeCurrency(m.effect) }}</span>
              </li>
            </ul>
          </div>
        </div>
      </template>
    </div>
  </section>
</template>
