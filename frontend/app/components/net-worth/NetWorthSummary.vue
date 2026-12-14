<script setup lang="ts">
import type { TotalExplained } from '~/utils/totalsExplained'

defineProps<{
  netWorth: number
  investable: number
  assetTotal: number
  debtTotal: number
  /** Value shown under the total (money lent out, unvested stock). */
  belowTotal: number
  /** True when the figures are after tax and sale costs. */
  afterTax?: boolean
  /** What each total counts. Leave out to hide the info buttons. */
  explained?: { netWorth: TotalExplained; investable: TotalExplained }
  /** Institutions with more than their insurance limit. */
  insuranceOver?: number
}>()

const NET_WORTH_DEFINITION = 'Everything you own minus everything you owe, each item at its value × Share.'
const INVESTABLE_DEFINITION = 'Assets with "investable" on, at their value × Share. A home, a car and jewelry are off by default.'
</script>

<template>
  <div class="flex overflow-x-auto rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated)">
    <div class="flex shrink-0 items-stretch divide-x divide-(--ui-border) text-xs">
      <div class="flex min-w-36 flex-col justify-center px-4 py-3">
        <span class="text-2xs flex items-center gap-1 tracking-wide text-(--ui-text-muted) uppercase">
          Net worth<template v-if="afterTax"> (after tax)</template>
          <NetWorthTotalInfo v-if="explained" name="Net worth" :definition="NET_WORTH_DEFINITION" :explained="explained.netWorth" test-id="net-worth" />
        </span>
        <span data-testid="net-worth" class="text-base font-[var(--font-mono)] font-bold text-(--ui-text)">{{ formatCurrency(netWorth) }}</span>
      </div>
      <div class="flex min-w-36 flex-col justify-center px-4 py-3">
        <span class="text-2xs flex items-center gap-1 tracking-wide text-(--ui-text-muted) uppercase">
          Investable assets<template v-if="afterTax"> (after tax)</template>
          <NetWorthTotalInfo
            v-if="explained"
            name="Investable assets"
            :definition="INVESTABLE_DEFINITION"
            :explained="explained.investable"
            test-id="investable"
          />
        </span>
        <span data-testid="investable" class="text-base font-[var(--font-mono)] font-bold text-(--ui-text)">{{ formatCurrency(investable) }}</span>
      </div>
      <div class="flex min-w-28 flex-col justify-center px-4 py-3">
        <span class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">Assets<template v-if="afterTax"> (after tax)</template></span>
        <span class="text-sm font-[var(--font-mono)] font-bold text-(--ui-text)">{{ formatCurrency(assetTotal) }}</span>
      </div>
      <div class="flex min-w-28 flex-col justify-center px-4 py-3">
        <span class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">Debts</span>
        <span class="text-sm font-[var(--font-mono)] font-bold text-(--ui-text)">{{ formatCurrency(debtTotal) }}</span>
      </div>
      <div class="flex min-w-28 flex-col justify-center px-4 py-3">
        <span class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">Under the total</span>
        <span class="text-sm font-[var(--font-mono)] font-bold text-(--ui-text-muted)">{{ formatCurrency(belowTotal) }}</span>
      </div>
      <a
        v-if="insuranceOver"
        href="#insurance-limits"
        data-testid="insurance-warning"
        class="flex min-w-28 flex-col justify-center px-4 py-3 text-[var(--color-signal-red)] hover:underline"
      >
        <span class="text-2xs tracking-wide uppercase">Insurance</span>
        <span class="text-sm font-bold">{{ insuranceOver }} over limit</span>
      </a>
    </div>
  </div>
</template>
