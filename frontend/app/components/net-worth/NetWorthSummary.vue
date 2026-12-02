<script setup lang="ts">
defineProps<{
  netWorth: number
  investable: number
  assetTotal: number
  debtTotal: number
  /** Value shown under the total (money lent out, unvested stock). */
  belowTotal: number
  /** True when the figures are after tax and sale costs. */
  afterTax?: boolean
}>()
</script>

<template>
  <div class="flex overflow-x-auto rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated)">
    <div class="flex shrink-0 items-stretch divide-x divide-(--ui-border) text-xs">
      <div class="flex min-w-36 flex-col justify-center px-4 py-3">
        <span class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">Net worth<template v-if="afterTax"> (after tax)</template></span>
        <span data-testid="net-worth" class="text-base font-[var(--font-mono)] font-bold text-(--ui-text)">{{ formatCurrency(netWorth) }}</span>
      </div>
      <div class="flex min-w-36 flex-col justify-center px-4 py-3">
        <span class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">Investable assets<template v-if="afterTax"> (after tax)</template></span>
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
    </div>
  </div>
</template>
