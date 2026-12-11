<script setup lang="ts">
import { computed } from 'vue'
import { formatCurrency, formatPercent } from '~/utils/format'
import { chartSeriesVar } from '~/utils/chartPalette'
import type { BreakdownRow } from '~/utils/allocation'

const props = defineProps<{
  title: string
  rows: BreakdownRow[]
  /** A line under the title, for example what the total covers. */
  note?: string
  /** Prefix of the `data-testid` values. */
  testId: string
}>()

const chartData = computed(() => props.rows.filter((r) => r.value > 0).map((r) => ({ label: r.label, value: r.value })))

/** The color the chart gives each row: its place among the rows with a value. Rows without a value have no slice. */
const colorByKey = computed(() => new Map(props.rows.filter((r) => r.value > 0).map((r, i) => [r.key, chartSeriesVar(i)])))
</script>

<template>
  <section class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated)" :data-testid="`${testId}-card`">
    <div class="border-b border-(--ui-border) px-3 py-2">
      <h2 class="text-xs font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">{{ title }}</h2>
      <p v-if="note" class="text-2xs mt-0.5 text-(--ui-text-muted)">{{ note }}</p>
    </div>
    <!-- The table names every slice, so the chart has no legend: a long legend would scroll inside the chart. -->
    <ApexDonutChart :data="chartData" :height="240" :legend="false" />
    <table v-if="rows.length > 0" class="min-w-full text-xs">
      <tbody>
        <tr v-for="row in rows" :key="row.key" class="border-t border-(--ui-border)/60" :data-testid="`${testId}-row`">
          <th scope="row" class="px-3 py-1.5 text-left font-normal text-(--ui-text)">
            <span class="flex items-center gap-2">
              <span
                class="h-2 w-2 shrink-0 rounded-full"
                :class="colorByKey.has(row.key) ? '' : 'border border-(--ui-border)'"
                :style="colorByKey.has(row.key) ? { backgroundColor: colorByKey.get(row.key) } : undefined"
                aria-hidden="true"
              />
              {{ row.label }}
            </span>
          </th>
          <td class="px-3 py-1.5 text-right font-[var(--font-mono)] text-(--ui-text)">{{ formatCurrency(row.value) }}</td>
          <td class="px-3 py-1.5 text-right font-[var(--font-mono)] text-(--ui-text-muted)">{{ formatPercent(row.pct) }}</td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
