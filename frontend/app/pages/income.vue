<script setup lang="ts">
import { computed, ref } from 'vue'
import { useAccountFilter } from '~/composables/useAccountFilter'
import { useDataStore } from '~/stores/data.store'
import { incomeByMonth, incomeBySymbol, incomeYears, totalIncome } from '~/utils/income'

const dataStore = useDataStore()

const { selected: selectedAccountId, showClosed, items: accountItems, closedCount } = useAccountFilter(ref<string | null>(null))

const accountRecords = computed(() => dataStore.allIncome.filter((r) => selectedAccountId.value === 'ALL' || r.accountId === selectedAccountId.value))
const recordsOf = (year: number) => accountRecords.value.filter((r) => r.taxYear === year)

const years = computed(() => incomeYears(accountRecords.value))
const menuYears = computed(() => (years.value.length > 0 ? years.value : [new Date().getFullYear()]))

/** The chosen year, or the newest year with income when the chosen account has none in it. */
const selectedYear = computed({
  get: () => (menuYears.value.includes(dataStore.selectedYear) ? dataStore.selectedYear : menuYears.value[0]!),
  set: (year: number) => dataStore.setIncomeYear(year),
})

const totals = computed(() => totalIncome(recordsOf(selectedYear.value)))
const cards = computed(() => [
  { id: 'total', label: `Total income (${selectedYear.value})`, value: totals.value.total },
  { id: 'dividends', label: 'Dividends', value: totals.value.dividends },
  { id: 'interest', label: 'Interest', value: totals.value.interest },
  { id: 'crypto', label: 'Crypto rewards', value: totals.value.cryptoRewards },
])
const yearRows = computed(() => menuYears.value.map((year) => ({ year, ...totalIncome(recordsOf(year)) })))
const bySymbol = computed(() => incomeBySymbol(recordsOf(selectedYear.value), recordsOf(selectedYear.value - 1)))
const months = computed(() =>
  incomeByMonth(recordsOf(selectedYear.value)).map((month, index) => ({
    ...month,
    number: index + 1,
    label: new Date(selectedYear.value, index, 1).toLocaleString('en-US', { month: 'short' }),
  })),
)
</script>

<template>
  <div class="mx-auto w-full max-w-7xl space-y-6 px-4 py-4">
    <h1 class="sr-only">Income</h1>
    <div class="flex items-center justify-between">
      <UButton label="Investments" to="/dashboard" color="neutral" variant="ghost" size="xs" />
    </div>

    <div class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) p-3">
      <div class="flex min-w-0 flex-wrap items-center gap-3">
        <USelect
          v-model="selectedYear"
          :items="menuYears.map((y) => ({ label: String(y), value: y }))"
          aria-label="Select tax year"
          size="xs"
          variant="outline"
          color="neutral"
          class="w-32"
        />
        <AccountFilter v-model:selected="selectedAccountId" v-model:show-closed="showClosed" :items="accountItems" :closed-count="closedCount" />
      </div>
    </div>

    <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div v-for="card in cards" :key="card.id" :data-testid="`income-${card.id}`" class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) p-3">
        <p class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">{{ card.label }}</p>
        <p class="text-lg font-[var(--font-mono)] font-bold text-(--ui-text)">{{ formatCurrency(card.value) }}</p>
      </div>
    </div>

    <div class="overflow-hidden rounded-sm border border-(--ui-border)">
      <div class="border-b border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-1.5">
        <span class="text-xs font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Year-over-year</span>
      </div>
      <div class="relative overflow-x-auto">
        <table data-testid="income-years" class="min-w-full text-xs">
          <thead>
            <tr class="border-b border-(--ui-border)">
              <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Year</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Total dividends</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Total interest</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">
                Total crypto rewards
              </th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Total income</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in yearRows" :key="row.year" class="border-b border-(--ui-border)/60">
              <td class="px-3 py-2 font-medium">{{ row.year }}</td>
              <td class="px-3 py-2 text-right">{{ formatCurrency(row.dividends) }}</td>
              <td class="px-3 py-2 text-right">{{ formatCurrency(row.interest) }}</td>
              <td class="px-3 py-2 text-right">{{ formatCurrency(row.cryptoRewards) }}</td>
              <td class="px-3 py-2 text-right">{{ formatCurrency(row.total) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="overflow-hidden rounded-sm border border-(--ui-border)">
      <div class="border-b border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-1.5">
        <span class="text-xs font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Income by security</span>
      </div>
      <div class="relative overflow-x-auto">
        <table data-testid="income-securities" class="min-w-full text-xs">
          <thead>
            <tr class="border-b border-(--ui-border)">
              <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Symbol</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Total</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Prior year</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Dividend</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Interest</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Crypto rewards</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in bySymbol" :key="row.symbol" class="border-b border-(--ui-border)/60">
              <td class="px-3 py-2 font-medium">{{ row.symbol }}</td>
              <td class="px-3 py-2 text-right">{{ formatCurrency(row.total) }}</td>
              <td class="px-3 py-2 text-right">{{ formatCurrency(row.priorYearTotal) }}</td>
              <td class="px-3 py-2 text-right">{{ formatCurrency(row.dividends) }}</td>
              <td class="px-3 py-2 text-right">{{ formatCurrency(row.interest) }}</td>
              <td class="px-3 py-2 text-right">{{ formatCurrency(row.cryptoRewards) }}</td>
            </tr>
            <tr v-if="bySymbol.length === 0">
              <td colspan="6" class="px-3 py-6 text-center text-(--ui-text-muted)">No income records for this selection.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="rounded-sm border border-(--ui-border)">
      <div class="border-b border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-1.5">
        <span class="text-xs font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Monthly calendar</span>
      </div>
      <div class="grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
        <div
          v-for="month in months"
          :key="month.number"
          :data-testid="`income-month-${month.number}`"
          class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) p-3"
        >
          <p class="text-sm font-semibold">{{ month.label }}</p>
          <p class="mt-1 text-xs text-(--ui-text-muted)">Dividends</p>
          <p class="text-sm">{{ formatCurrency(month.dividends) }}</p>
          <p class="mt-1 text-xs text-(--ui-text-muted)">Interest</p>
          <p class="text-sm">{{ formatCurrency(month.interest) }}</p>
          <p class="mt-1 text-xs text-(--ui-text-muted)">Crypto rewards</p>
          <p class="text-sm">{{ formatCurrency(month.cryptoRewards) }}</p>
          <p class="mt-2 text-xs text-(--ui-text-muted)">Total</p>
          <p class="text-base font-semibold">{{ formatCurrency(month.total) }}</p>
        </div>
      </div>
    </div>
  </div>
</template>
