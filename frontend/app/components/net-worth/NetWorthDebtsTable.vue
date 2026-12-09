<script setup lang="ts">
import { useUiStore } from '~/stores/ui'
import type { DebtLine } from '~/utils/netWorth'

const props = defineProps<{
  title: string
  lines: DebtLine[]
  /** Effect on Net worth of each item over a range, by `debt:<id>`: a Debt that went down is positive. Leave out to hide the Change column. */
  changes?: Record<string, number> | null
}>()

const emit = defineEmits<{ edit: [id: string] }>()

const ui = useUiStore()

function changeOf(line: DebtLine): number {
  return props.changes?.[`debt:${line.debt.id}`] ?? 0
}

function asOfLabel(line: DebtLine): string {
  const closedOn = line.debt.closedOn
  if (line.isClosed && closedOn) return `Closed ${ui.formatDate(closedOn)}`
  return line.asOf ? ui.formatDate(line.asOf) : 'No value yet'
}

const RATE_FORMAT = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 })

function rateLabel(line: DebtLine): string {
  const rate = line.debt.interestRatePct
  return rate === null ? '' : `${RATE_FORMAT.format(rate)}%`
}
</script>

<template>
  <section>
    <h2 class="text-2xs mb-2 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">{{ title }}</h2>
    <div class="overflow-hidden rounded-sm border border-(--ui-border)">
      <div class="relative overflow-x-auto">
        <table class="min-w-full text-xs">
          <thead>
            <tr class="border-b border-(--ui-border) bg-(--ui-bg-elevated)">
              <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Name</th>
              <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Owner</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Share</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Rate</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Balance</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Counted</th>
              <th
                v-if="changes"
                scope="col"
                title="A balance that went down raises net worth, so it shows +"
                class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase"
              >
                Net worth effect
              </th>
              <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">As of</th>
              <th scope="col" class="px-3 py-2"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(line, i) in lines"
              :key="line.debt.id"
              class="border-b border-(--ui-border)/60 transition-colors hover:bg-(--ui-bg-elevated)/50"
              :class="i % 2 === 1 ? 'bg-(--ui-bg-elevated)/30' : ''"
            >
              <td class="px-3 py-2.5">
                <p class="font-medium text-(--ui-text)">{{ line.debt.displayName }}</p>
                <p v-if="line.linkedAssetName" class="text-2xs text-(--ui-text-muted)">Paid for {{ line.linkedAssetName }}</p>
              </td>
              <td class="px-3 py-2.5 text-(--ui-text-muted)">{{ line.ownerName }}</td>
              <td class="px-3 py-2.5 text-right font-[var(--font-mono)] text-(--ui-text)">{{ line.debt.sharePct }}%</td>
              <td class="px-3 py-2.5 text-right font-[var(--font-mono)] text-(--ui-text)" data-testid="debt-rate">{{ rateLabel(line) }}</td>
              <td class="px-3 py-2.5 text-right font-[var(--font-mono)] text-(--ui-text)">{{ formatCurrency(line.value) }}</td>
              <td class="px-3 py-2.5 text-right font-[var(--font-mono)] font-semibold text-(--ui-text)">{{ formatCurrency(line.counted) }}</td>
              <td v-if="changes" data-testid="item-change" class="px-3 py-2.5 text-right font-[var(--font-mono)]" :class="signClass(changeOf(line))">
                {{ changeOf(line) === 0 ? '—' : formatChangeCurrency(changeOf(line)) }}
              </td>
              <td class="px-3 py-2.5 text-(--ui-text-muted)">{{ asOfLabel(line) }}</td>
              <td class="px-3 py-2.5 text-right">
                <UButton
                  label="Edit"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  :aria-label="`Edit ${line.debt.displayName}`"
                  @click="emit('edit', line.debt.id)"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </section>
</template>
