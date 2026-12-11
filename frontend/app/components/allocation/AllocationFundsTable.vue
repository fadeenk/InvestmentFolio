<script setup lang="ts">
import { ref } from 'vue'
import { useUiStore } from '~/stores/ui'
import { AllocationClass } from '~/types/enums'
import { formatCurrency } from '~/utils/format'
import { CLASS_LABELS } from '~/utils/fundTables'
import type { FundRow, FundStatus } from '~/utils/allocation'

defineProps<{ funds: FundRow[] }>()

const ui = useUiStore()
const editing = ref<string | null>(null)

const STATUS_LABELS: Record<FundStatus, string> = {
  data: 'Yahoo data',
  stale: 'Yahoo data, over 30 days old',
  override: 'Set by you',
  missing: 'No data',
}

function dataLabel(fund: FundRow): string {
  const base = STATUS_LABELS[fund.status]
  const date = fund.fetchedAt ? ` (${ui.formatDate(fund.fetchedAt.slice(0, 10))})` : ''
  return `${base}${date}${fund.hasOverride && fund.status !== 'override' ? ', with your changes' : ''}`
}
</script>

<template>
  <section class="overflow-hidden rounded-sm border border-(--ui-border)" data-testid="funds-card">
    <div class="border-b border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-2">
      <h2 class="text-xs font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Funds and stocks</h2>
      <p class="text-2xs mt-0.5 text-(--ui-text-muted)">Edit a holding to set its class, region or size by hand.</p>
    </div>
    <p v-if="funds.length === 0" class="px-3 py-4 text-xs text-(--ui-text-muted)">No holdings in investment accounts.</p>
    <div v-else class="relative overflow-x-auto">
      <table class="min-w-full text-xs">
        <thead>
          <tr class="border-b border-(--ui-border) bg-(--ui-bg-elevated)">
            <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Holding</th>
            <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Value</th>
            <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Mostly</th>
            <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Data</th>
            <th scope="col" class="px-3 py-2"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <template v-for="fund in funds" :key="fund.symbol">
            <tr class="border-b border-(--ui-border)/60" data-testid="fund-row">
              <td class="px-3 py-2">
                <p class="font-[var(--font-mono)] font-medium text-(--ui-text)">{{ fund.symbol }}</p>
                <p v-if="fund.name || fund.category" class="text-2xs text-(--ui-text-muted)">
                  {{ [fund.name, fund.category].filter(Boolean).join(' · ') }}
                </p>
              </td>
              <td class="px-3 py-2 text-right font-[var(--font-mono)] text-(--ui-text)">{{ formatCurrency(fund.value) }}</td>
              <td class="px-3 py-2 text-(--ui-text)">
                {{ CLASS_LABELS[fund.topClass] }}
                <span v-if="fund.unclassifiedValue >= 0.5 && fund.topClass !== AllocationClass.Unclassified" class="text-2xs text-(--ui-text-muted)">
                  ({{ formatCurrency(fund.unclassifiedValue) }} not classified)
                </span>
              </td>
              <td
                class="px-3 py-2"
                :class="fund.status === 'missing' && fund.unclassifiedValue >= 0.5 ? 'text-[var(--color-signal-red)]' : 'text-(--ui-text-muted)'"
              >
                {{ dataLabel(fund) }}
              </td>
              <td class="px-3 py-2 text-right">
                <UButton
                  :label="editing === fund.symbol ? 'Close' : 'Edit'"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  :data-testid="`fund-edit-${fund.symbol}`"
                  @click="editing = editing === fund.symbol ? null : fund.symbol"
                />
              </td>
            </tr>
            <tr v-if="editing === fund.symbol" class="border-b border-(--ui-border)/60 bg-(--ui-bg-elevated)/40">
              <td colspan="5"><AllocationFundEditor :symbol="fund.symbol" @done="editing = null" /></td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
  </section>
</template>
