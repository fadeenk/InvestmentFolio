<script setup lang="ts">
import { computed, ref } from 'vue'
import { useAccountFilter } from '~/composables/useAccountFilter'
import { useDataStore } from '~/stores/data.store'
import { useMarketStore } from '~/stores/market.store'
import type { Position } from '~/types/vault'

const dataStore = useDataStore()
const marketStore = useMarketStore()

const activeTab = ref<'OPEN' | 'CLOSED'>('OPEN')
const expandedPositionIds = ref<Set<string>>(new Set())

const totals = computed(() => dataStore.portfolioSummary)

const positions = computed(() => {
  return [...dataStore.visiblePositions].sort((a, b) => b.marketValue - a.marketValue)
})

const accountNameById = computed(() => {
  return new Map(dataStore.allAccounts.map((account) => [account.id, account.displayName]))
})

const { showClosed, items: accountItems, closedCount, selected: selectedAccount } = useAccountFilter()

const availableTaxYears = computed(() => {
  if (dataStore.availableTaxYears.length > 0) return dataStore.availableTaxYears
  return [new Date().getFullYear()]
})

const closedLotsForYear = computed(() => dataStore.visibleClosedLots)

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString('en-US')
}

function toggleExpanded(positionId: string): void {
  const next = new Set(expandedPositionIds.value)
  if (next.has(positionId)) {
    next.delete(positionId)
  } else {
    next.add(positionId)
  }
  expandedPositionIds.value = next
}

function isExpanded(positionId: string): boolean {
  return expandedPositionIds.value.has(positionId)
}

/** Shares whose cost is missing. When all of them are, the Position has no average cost and no gain to show. */
function missingShares(position: Position): { some: boolean; all: boolean } {
  const missing = position.costMissingQuantity ?? 0
  return { some: missing > 0, all: missing >= position.quantity }
}

function lotsForPosition(accountId: string, symbol: string) {
  return dataStore.openLots.filter((lot) => lot.accountId === accountId && lot.symbol.toUpperCase() === symbol.toUpperCase())
}

function holdingPeriodLabel(accountId: string, symbol: string): string {
  const lots = lotsForPosition(accountId, symbol)
  if (lots.length === 0) return 'N/A'
  const maxDays = Math.max(...lots.map((lot) => lot.daysHeld))
  return `${maxDays}d`
}
</script>

<template>
  <div class="mx-auto w-full max-w-7xl space-y-6 px-4 py-4">
    <h1 class="sr-only">Positions</h1>
    <div class="flex items-center justify-between">
      <UButton label="Investments" to="/dashboard" color="neutral" variant="ghost" size="xs" />
    </div>

    <div class="relative flex overflow-x-auto rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated)">
      <div class="flex divide-x divide-(--ui-border) text-xs">
        <div class="flex min-w-24 flex-col justify-center px-4 py-3">
          <span class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">Total Value</span>
          <span class="text-sm font-[var(--font-mono)] font-bold text-(--ui-text)">
            {{ formatCurrency(totals.totalMarketValue + totals.totalCashBalance) }}
          </span>
        </div>
        <div class="flex min-w-24 flex-col justify-center px-4 py-3">
          <span class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">Market Value</span>
          <span class="text-sm font-[var(--font-mono)] font-bold text-(--ui-text)">
            {{ formatCurrency(totals.totalMarketValue) }}
          </span>
        </div>
        <div class="flex min-w-24 flex-col justify-center px-4 py-3">
          <span class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">Cash</span>
          <span class="text-sm font-[var(--font-mono)] font-bold text-(--ui-text)">
            {{ formatCurrency(totals.totalCashBalance) }}
          </span>
        </div>
        <div class="flex min-w-24 flex-col justify-center px-4 py-3">
          <span class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">Cost Basis</span>
          <span class="text-sm font-[var(--font-mono)] font-bold text-(--ui-text)">
            {{ formatCurrency(totals.totalCostBasis) }}
          </span>
        </div>
        <div class="flex min-w-24 flex-col justify-center px-4 py-3">
          <span class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">Day Change</span>
          <span class="text-sm font-[var(--font-mono)] font-bold" :class="signClass(totals.totalDayGainLoss)">
            {{ formatCurrency(totals.totalDayGainLoss) }}
            <span class="text-2xs">({{ formatPercent(totals.totalDayGainLossPct) }})</span>
          </span>
        </div>
        <div class="flex min-w-24 flex-col justify-center px-4 py-3">
          <span class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">Total G/L</span>
          <span class="text-sm font-[var(--font-mono)] font-bold" :class="signClass(totals.totalUnrealizedGainLoss)">
            {{ formatCurrency(totals.totalUnrealizedGainLoss) }}
            <span class="text-2xs">({{ formatPercent(totals.totalUnrealizedGainLossPct) }})</span>
          </span>
        </div>
      </div>
    </div>

    <div data-testid="account-filter-bar" class="flex flex-wrap items-center gap-3 rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-2">
      <AccountFilter v-model:selected="selectedAccount" v-model:show-closed="showClosed" :items="accountItems" :closed-count="closedCount" />
      <div class="ml-auto flex items-center gap-2">
        <UButton
          label="Refresh"
          icon="i-lucide-refresh-cw"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Refresh market data"
          :loading="marketStore.isSyncing"
          :disabled="marketStore.isSyncing"
          @click="marketStore.refreshMarketData()"
        />
        <span v-if="marketStore.lastError" class="text-2xs text-[var(--color-signal-red)]" role="alert">{{ marketStore.lastError }}</span>
        <span v-if="marketStore.syncStatus === 'SUCCESS' && !marketStore.isSyncing" class="text-2xs text-[var(--color-accent-text)]">Updated</span>
      </div>
    </div>

    <PositionsCheckRecords />

    <div class="flex gap-2">
      <UButton
        label="Open positions"
        size="xs"
        :color="activeTab === 'OPEN' ? 'primary' : 'neutral'"
        :variant="activeTab === 'OPEN' ? 'solid' : 'ghost'"
        @click="activeTab = 'OPEN'"
      />
      <UButton
        label="Closed positions"
        size="xs"
        :color="activeTab === 'CLOSED' ? 'primary' : 'neutral'"
        :variant="activeTab === 'CLOSED' ? 'solid' : 'ghost'"
        @click="activeTab = 'CLOSED'"
      />
    </div>

    <div v-if="activeTab === 'OPEN'" class="overflow-hidden rounded-sm border border-(--ui-border)">
      <div class="flex items-center justify-between border-b border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-1.5">
        <span class="text-xs font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Open positions</span>
        <span class="text-2xs text-(--ui-text-muted)">{{ positions.length }} total</span>
      </div>
      <div class="relative overflow-x-auto">
        <table class="min-w-full text-xs">
          <thead>
            <tr class="border-b border-(--ui-border)">
              <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Symbol</th>
              <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Account</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Quantity</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Avg cost</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Price</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Market value</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Unrealized G/L</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Day G/L</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Holding period</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Lots</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="position in positions" :key="position.id">
              <tr class="border-b border-(--ui-border)/60">
                <td class="px-3 py-2 font-medium">{{ position.symbol }}</td>
                <td class="px-3 py-2">{{ accountNameById.get(position.accountId) ?? 'Unknown account' }}</td>
                <td class="px-3 py-2 text-right">{{ formatNumber(position.quantity) }}</td>
                <td class="px-3 py-2 text-right">{{ missingShares(position).all ? 'Cost missing' : formatCurrency(position.avgCost) }}</td>
                <td class="px-3 py-2 text-right">{{ formatCurrency(position.currentPrice) }}</td>
                <td class="px-3 py-2 text-right">{{ formatCurrency(position.marketValue) }}</td>
                <td class="px-3 py-2 text-right" :class="signClass(position.unrealizedGainLoss)">
                  <template v-if="missingShares(position).all">Gain unknown</template>
                  <template v-else>{{ formatCurrency(position.unrealizedGainLoss) }} ({{ formatPercent(position.unrealizedGainLossPct) }})</template>
                  <p v-if="missingShares(position).some && !missingShares(position).all" class="text-2xs text-(--ui-text-muted)">
                    Cost missing for {{ formatNumber(position.costMissingQuantity ?? 0) }} shares
                  </p>
                </td>
                <td class="px-3 py-2 text-right" :class="signClass(position.dayGainLoss)">
                  {{ formatCurrency(position.dayGainLoss) }} ({{ formatPercent(position.dayGainLossPct) }})
                </td>
                <td class="px-3 py-2 text-right">{{ holdingPeriodLabel(position.accountId, position.symbol) }}</td>
                <td class="px-3 py-2 text-right">
                  <UButton :label="isExpanded(position.id) ? 'Hide' : 'Show'" size="xs" color="neutral" variant="ghost" @click="toggleExpanded(position.id)" />
                </td>
              </tr>
              <tr v-if="isExpanded(position.id)" class="border-b border-(--ui-border)/60 bg-(--ui-bg-elevated)">
                <td colspan="10" class="px-3 py-3">
                  <div class="relative overflow-x-auto">
                    <table class="min-w-full text-xs">
                      <thead>
                        <tr class="border-b border-(--ui-border)">
                          <th scope="col" class="text-2xs px-2 py-1 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">
                            Lot ID
                          </th>
                          <th scope="col" class="text-2xs px-2 py-1 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">
                            Acquired
                          </th>
                          <th scope="col" class="text-2xs px-2 py-1 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">
                            Acquired price
                          </th>
                          <th scope="col" class="text-2xs px-2 py-1 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Qty</th>
                          <th scope="col" class="text-2xs px-2 py-1 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">
                            Cost basis
                          </th>
                          <th scope="col" class="text-2xs px-2 py-1 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">
                            Current value
                          </th>
                          <th scope="col" class="text-2xs px-2 py-1 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">
                            Unrealized G/L
                          </th>
                          <th scope="col" class="text-2xs px-2 py-1 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">
                            Wash sale
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="lot in lotsForPosition(position.accountId, position.symbol)" :key="lot.id" class="border-b border-(--ui-border)/40">
                          <td class="px-2 py-1">{{ lot.id.slice(0, 8) }}</td>
                          <td class="px-2 py-1">{{ formatDate(lot.acquiredDate) }}</td>
                          <td class="px-2 py-1 text-right">{{ lot.costMissing ? '-' : formatCurrency(lot.acquiredPrice) }}</td>
                          <td class="px-2 py-1 text-right">{{ formatNumber(lot.remainingQuantity) }}</td>
                          <td class="px-2 py-1 text-right">
                            <div class="flex flex-wrap items-center justify-end gap-2">
                              {{ lot.costMissing ? 'Cost missing' : formatCurrency(lot.adjustedCostBasis) }}
                              <PositionsLotCost :transaction-id="lot.openingTransactionId" />
                            </div>
                          </td>
                          <td class="px-2 py-1 text-right">{{ formatCurrency(lot.currentValue) }}</td>
                          <td class="px-2 py-1 text-right" :class="signClass(lot.unrealizedGainLoss)">
                            <template v-if="lot.costMissing">Gain unknown</template>
                            <template v-else>{{ formatCurrency(lot.unrealizedGainLoss) }} ({{ formatPercent(lot.unrealizedGainLossPct) }})</template>
                          </td>
                          <td class="px-2 py-1 text-right">{{ lot.isWashSale ? 'Yes' : 'No' }}</td>
                        </tr>
                        <tr v-if="lotsForPosition(position.accountId, position.symbol).length === 0">
                          <td colspan="8" class="px-2 py-2 text-center text-(--ui-text-muted)">No open tax lots for this position.</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </td>
              </tr>
            </template>
            <tr v-if="positions.length === 0">
              <td colspan="10" class="px-3 py-6 text-center text-(--ui-text-muted)">No positions found.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div v-else data-testid="closed-lots" class="overflow-hidden rounded-sm border border-(--ui-border)">
      <div class="flex items-center justify-between border-b border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-1.5">
        <span class="text-xs font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Closed positions</span>
        <div class="flex items-center gap-2">
          <USelect
            :value="dataStore.selectedTaxYear"
            :items="availableTaxYears.map((y) => ({ label: String(y), value: y }))"
            aria-label="Select tax year"
            size="xs"
            variant="outline"
            color="neutral"
            @update:model-value="dataStore.setSelectedTaxYear(Number($event))"
          />
        </div>
      </div>
      <div class="relative overflow-x-auto">
        <table class="min-w-full text-xs">
          <thead>
            <tr class="border-b border-(--ui-border)">
              <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Sold date</th>
              <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Symbol</th>
              <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Account</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Cost</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Proceeds</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Realized G/L</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Term</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="lot in closedLotsForYear" :key="lot.id" class="border-b border-(--ui-border)/60">
              <td class="px-3 py-2">{{ formatDate(lot.soldDate) }}</td>
              <td class="px-3 py-2 font-medium">{{ lot.symbol }}</td>
              <td class="px-3 py-2">{{ accountNameById.get(lot.accountId) ?? 'Unknown account' }}</td>
              <td class="px-3 py-2 text-right">
                <div class="flex flex-wrap items-center justify-end gap-2">
                  {{ lot.costMissing ? 'Cost missing' : formatCurrency(lot.costBasis) }}
                  <PositionsLotCost :transaction-id="lot.openingTransactionId" />
                </div>
              </td>
              <td class="px-3 py-2 text-right">{{ formatCurrency(lot.proceeds) }}</td>
              <td class="px-3 py-2 text-right" :class="signClass(lot.realizedGainLoss)">
                <template v-if="lot.costMissing">Gain unknown</template>
                <template v-else>
                  {{ formatCurrency(lot.realizedGainLoss) }} ({{ formatPercent(lot.costBasis > 0 ? (lot.realizedGainLoss / lot.costBasis) * 100 : 0) }})
                </template>
                <p v-if="lot.interest" class="text-2xs text-(--ui-text-muted)">Interest {{ formatCurrency(lot.interest) }}</p>
              </td>
              <td class="px-3 py-2 text-right">{{ lot.costMissing ? '-' : lot.termType }}</td>
            </tr>
            <tr v-if="closedLotsForYear.length === 0">
              <td colspan="7" class="px-3 py-6 text-center text-(--ui-text-muted)">No closed lots found for this tax year and account.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>
