<script setup lang="ts">
import type { AfterTaxRow } from '~/utils/afterTax'

defineProps<{
  title: string
  rows: AfterTaxRow[]
  /** Market value of the counted Assets. */
  assetTotal: number
  /** Tax and cost of the counted Assets. */
  totalTax: number
  afterTaxTotal: number
}>()
</script>

<template>
  <section data-testid="after-tax-table">
    <h2 class="text-2xs mb-2 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">{{ title }}</h2>
    <div class="overflow-hidden rounded-sm border border-(--ui-border)">
      <div class="overflow-x-auto">
        <table class="min-w-full text-xs">
          <thead>
            <tr class="border-b border-(--ui-border) bg-(--ui-bg-elevated)">
              <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Name</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Market value</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Tax and cost</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">After tax</th>
              <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Basis</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(row, i) in rows"
              :key="row.assetId"
              class="border-b border-(--ui-border)/60 transition-colors hover:bg-(--ui-bg-elevated)/50"
              :class="i % 2 === 1 ? 'bg-(--ui-bg-elevated)/30' : ''"
            >
              <td class="px-3 py-2.5">
                <p class="font-medium text-(--ui-text)">{{ row.name }}</p>
                <p class="text-2xs text-(--ui-text-muted)">{{ row.kindLabel }}</p>
              </td>
              <td class="px-3 py-2.5 text-right font-[var(--font-mono)] text-(--ui-text)">{{ formatCurrency(row.counted) }}</td>
              <td class="px-3 py-2.5 text-right font-[var(--font-mono)] text-(--ui-text-muted)">
                {{ row.tax > 0 ? `-${formatCurrency(row.tax)}` : formatCurrency(0) }}
              </td>
              <td class="px-3 py-2.5 text-right font-[var(--font-mono)] font-semibold text-(--ui-text)">{{ formatCurrency(row.afterTax) }}</td>
              <td class="px-3 py-2.5 text-(--ui-text-muted)">{{ row.basisLabel }}</td>
            </tr>
            <tr v-if="rows.length === 0">
              <td colspan="5" class="px-3 py-6 text-center text-(--ui-text-muted)">No assets counted yet.</td>
            </tr>
          </tbody>
          <tfoot v-if="rows.length > 0">
            <tr class="border-t border-(--ui-border) bg-(--ui-bg-elevated)">
              <th scope="row" class="px-3 py-2 text-left font-semibold text-(--ui-text)">Total</th>
              <td data-testid="after-tax-market-total" class="px-3 py-2 text-right font-[var(--font-mono)] font-semibold text-(--ui-text)">
                {{ formatCurrency(assetTotal) }}
              </td>
              <td class="px-3 py-2 text-right font-[var(--font-mono)] font-semibold text-(--ui-text-muted)">
                {{ totalTax > 0 ? `-${formatCurrency(totalTax)}` : formatCurrency(0) }}
              </td>
              <td data-testid="after-tax-total" class="px-3 py-2 text-right font-[var(--font-mono)] font-semibold text-(--ui-text)">
                {{ formatCurrency(afterTaxTotal) }}
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
    <p class="mt-2 text-xs text-(--ui-text-muted)">
      An estimate from the rates in <NuxtLink to="/settings" class="underline">Settings</NuxtLink>. The file keeps the market value.
    </p>
  </section>
</template>
