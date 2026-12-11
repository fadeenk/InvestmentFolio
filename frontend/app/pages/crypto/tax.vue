<script setup lang="ts">
import { computed, ref } from 'vue'
import { useCryptoStore } from '~/stores/crypto.store'
import { useUiStore } from '~/stores/ui'
import { useVaultStore } from '~/stores/vault.store'
import { TransactionType } from '~/types/enums'
import { TermType, VaultStatus } from '~/types/vault'
import { soldLotsToCsv } from '~/utils/cryptoReport'

const vault = useVaultStore()
const crypto = useCryptoStore()
const ui = useUiStore()

const isUnlocked = computed(() => vault.status === VaultStatus.UNLOCKED || vault.status === VaultStatus.SAVING)

const years = computed(() => (crypto.taxYears.length > 0 ? crypto.taxYears : [new Date().getFullYear()]))
const chosenYear = ref<number | null>(null)
const year = computed(() => chosenYear.value ?? years.value[0]!)
const yearItems = computed(() => years.value.map((y) => ({ label: String(y), value: y })))
const report = computed(() => crypto.reportFor(year.value))

const INCOME_LABELS: Record<string, string> = {
  [TransactionType.Staking]: 'Staking rewards',
  [TransactionType.Earn]: 'Earn rewards',
  [TransactionType.Airdrop]: 'Airdrops',
  [TransactionType.Mining]: 'Mining',
}

function downloadCsv(): void {
  if (!report.value) return
  const blob = new Blob([soldLotsToCsv(report.value)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `crypto-sales-${report.value.year}.csv`
  link.click()
  URL.revokeObjectURL(url)
}
</script>

<template>
  <div class="mx-auto w-full max-w-7xl space-y-6 px-4 py-4">
    <h1 class="sr-only">Crypto tax report</h1>

    <template v-if="!isUnlocked">
      <div class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-4 py-4">
        <p class="text-sm text-(--ui-text-muted)">Unlock your vault to see the crypto tax report.</p>
        <UButton label="Go to vault" color="primary" size="xs" to="/" class="mt-2" />
      </div>
    </template>

    <template v-else-if="report">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="text-xs text-(--ui-text-muted)">Tax year</span>
          <USelect :model-value="year" :items="yearItems" aria-label="Tax year" size="xs" @update:model-value="chosenYear = Number($event)" />
        </div>
        <div class="flex gap-2">
          <UButton
            label="Download sales as CSV"
            icon="i-lucide-download"
            size="xs"
            color="neutral"
            variant="outline"
            :disabled="report.sold.length === 0"
            @click="downloadCsv"
          />
          <UButton label="Back to crypto" size="xs" color="neutral" variant="ghost" to="/crypto" />
        </div>
      </div>

      <section data-testid="gain-totals">
        <h2 class="text-2xs mb-2 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Sales in {{ report.year }}</h2>
        <div class="grid gap-3 sm:grid-cols-3">
          <div
            v-for="part in [
              { label: 'Short term', totals: report.shortTerm },
              { label: 'Long term', totals: report.longTerm },
              { label: 'Total', totals: report.total },
            ]"
            :key="part.label"
            class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-3"
          >
            <p class="text-2xs text-(--ui-text-muted)">{{ part.label }}</p>
            <p class="text-sm font-[var(--font-mono)] font-semibold" :class="signClass(part.totals.gainLoss)">{{ formatCurrency(part.totals.gainLoss) }}</p>
            <p class="text-2xs text-(--ui-text-muted)">
              Proceeds {{ formatCurrency(part.totals.proceeds) }} &middot; cost {{ formatCurrency(part.totals.costBasis) }}
            </p>
          </div>
        </div>
      </section>

      <section>
        <div class="overflow-hidden rounded-sm border border-(--ui-border)">
          <div class="relative overflow-x-auto">
            <table class="min-w-full text-xs">
              <thead>
                <tr class="border-b border-(--ui-border) bg-(--ui-bg-elevated)">
                  <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Description</th>
                  <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Acquired</th>
                  <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Sold</th>
                  <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Proceeds</th>
                  <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Cost basis</th>
                  <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Gain or loss</th>
                  <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Term</th>
                  <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Wallet</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in report.sold" :key="row.id" class="border-b border-(--ui-border)/60">
                  <td class="px-3 py-2 font-medium text-(--ui-text)">{{ formatQuantity(row.quantity) }} {{ row.symbol }}</td>
                  <td class="px-3 py-2 text-(--ui-text-muted)">{{ ui.formatDate(row.acquiredDate) }}</td>
                  <td class="px-3 py-2 text-(--ui-text-muted)">{{ ui.formatDate(row.soldDate) }}</td>
                  <td class="px-3 py-2 text-right font-[var(--font-mono)] text-(--ui-text)">{{ formatCurrency(row.proceeds) }}</td>
                  <td class="px-3 py-2 text-right font-[var(--font-mono)] text-(--ui-text)">{{ formatCurrency(row.costBasis) }}</td>
                  <td class="px-3 py-2 text-right font-[var(--font-mono)]" :class="signClass(row.gainLoss)">{{ formatCurrency(row.gainLoss) }}</td>
                  <td class="px-3 py-2 text-(--ui-text-muted)">{{ row.term === TermType.LONG_TERM ? 'Long' : 'Short' }}</td>
                  <td class="px-3 py-2 text-(--ui-text-muted)">{{ row.accountName }}</td>
                </tr>
                <tr v-if="report.sold.length === 0">
                  <td colspan="8" class="px-3 py-6 text-center text-(--ui-text-muted)">No crypto sales in {{ report.year }}.</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section data-testid="income-totals">
        <h2 class="text-2xs mb-2 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Income in {{ report.year }}</h2>
        <div class="overflow-hidden rounded-sm border border-(--ui-border)">
          <table class="min-w-full text-xs">
            <tbody>
              <tr v-for="row in report.income" :key="row.type" class="border-b border-(--ui-border)/60">
                <td class="px-3 py-2 text-(--ui-text)">{{ INCOME_LABELS[row.type] ?? row.type }}</td>
                <td class="px-3 py-2 text-right font-[var(--font-mono)] text-(--ui-text)">{{ formatCurrency(row.amount) }}</td>
              </tr>
              <tr v-if="report.income.length === 0">
                <td class="px-3 py-6 text-center text-(--ui-text-muted)" colspan="2">No crypto income in {{ report.year }}.</td>
              </tr>
              <tr v-else class="bg-(--ui-bg-elevated)">
                <td class="px-3 py-2 font-medium text-(--ui-text)">Total income</td>
                <td class="px-3 py-2 text-right font-[var(--font-mono)] font-semibold text-(--ui-text)">{{ formatCurrency(report.incomeTotal) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="text-2xs mt-2 text-(--ui-text-muted)">
          Lots are kept per wallet and sold newest first (LIFO). Moves between your own wallets have no gain. Crypto is left out of the wash-sale check.
        </p>
      </section>
    </template>
  </div>
</template>
