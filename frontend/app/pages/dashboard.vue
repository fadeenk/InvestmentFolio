<script setup lang="ts">
import { computed } from 'vue'
import { useAccountFilter } from '~/composables/useAccountFilter'
import { useDataStore, cutoffDate } from '~/stores/data.store'
import { useMarketStore } from '~/stores/market.store'
import { useVaultStore } from '~/stores/vault.store'
import { AssetKind, TimeRange, TransactionType } from '~/types/enums'
import { TermType, VaultStatus } from '~/types/vault'
import { sumBalanceHistories } from '~/utils/portfolioHistory'
import { positionCost } from '~/utils/positionCost'
import type { PortfolioSummary } from '~/types/vault'

const vault = useVaultStore()
const dataStore = useDataStore()
const marketStore = useMarketStore()

const isUnlocked = computed(() => vault.status === VaultStatus.UNLOCKED || vault.status === VaultStatus.SAVING)
/** This page covers investment accounts only. Cash and crypto accounts are on the Net worth and Crypto pages. */
const INVESTMENT_KINDS = [AssetKind.Investment] as const
const allAccounts = computed(() => (vault.accounts ?? []).filter((a) => a.kind === AssetKind.Investment))
const investmentIds = computed(() => new Set(allAccounts.value.map((a) => a.id)))
const investmentPositions = computed(() => dataStore.latestPositions.filter((p) => investmentIds.value.has(p.accountId)))
/** The accounts the filter, the accounts table and the Balances chart list: closed ones only when the user shows them. */
const {
  accounts: listedAccounts,
  showClosed,
  items: accountItems,
  closedCount,
  selected: selectedAccount,
} = useAccountFilter(undefined, { kinds: INVESTMENT_KINDS })
const accountFilter = computed(() => dataStore.selectedAccountId)
const selectedTimeRange = computed(() => dataStore.selectedTimeRange)

const accountNameById = computed(() => {
  return new Map(allAccounts.value.map((account) => [account.id, account.displayName]))
})

const timeRangeOptions = [TimeRange.ONE_DAY, TimeRange.ONE_WEEK, TimeRange.ONE_MONTH, TimeRange.THREE_MONTHS, TimeRange.YTD, TimeRange.ONE_YEAR, TimeRange.ALL]

const allAccountsSummary = computed<PortfolioSummary>(() => {
  const positions = investmentPositions.value
  const accounts = allAccounts.value
  const payload = vault.payload

  const totalMarketValue = positions.reduce((s, p) => s + p.marketValue, 0)
  const totalCostBasis = positions.reduce((s, p) => s + positionCost(p), 0)
  const totalUnrealizedGainLoss = positions.reduce((s, p) => s + p.unrealizedGainLoss, 0)
  const totalDayGainLoss = positions.reduce((s, p) => s + p.dayGainLoss, 0)
  const unrealizedPct = totalCostBasis > 0 ? (totalUnrealizedGainLoss / totalCostBasis) * 100 : 0
  const prevDayValue = totalMarketValue - totalDayGainLoss
  const dayPct = prevDayValue > 0 ? (totalDayGainLoss / prevDayValue) * 100 : 0
  const totalCashBalance = accounts.reduce((s, a) => s + a.cashBalance, 0)

  const currentYear = new Date().getFullYear()
  // Crypto lots and cash-account interest are in the same lists; this page counts investment accounts only.
  const isInvestment = (r: { accountId: string }): boolean => investmentIds.value.has(r.accountId)
  const closedLots = (payload?.closedLots ?? []).filter(isInvestment)
  const ytdRealizedClosed = closedLots.filter((l) => l.taxYear === currentYear)
  const ytdRealizedShort = ytdRealizedClosed.filter((l) => l.termType === TermType.SHORT_TERM).reduce((s, l) => s + l.realizedGainLoss, 0)
  const ytdRealizedLong = ytdRealizedClosed.filter((l) => l.termType === TermType.LONG_TERM).reduce((s, l) => s + l.realizedGainLoss, 0)

  const dividends = (payload?.dividends ?? []).filter(isInvestment)
  const ytdDividends = dividends.filter((d) => d.taxYear === currentYear && d.incomeType === TransactionType.Dividend).reduce((s, d) => s + d.amount, 0)
  const ytdInterest = dividends.filter((d) => d.taxYear === currentYear && d.incomeType === TransactionType.Interest).reduce((s, d) => s + d.amount, 0)

  return {
    totalMarketValue,
    totalCostBasis,
    totalUnrealizedGainLoss,
    totalUnrealizedGainLossPct: unrealizedPct,
    totalDayGainLoss,
    totalDayGainLossPct: dayPct,
    totalCashBalance,
    ytdRealizedGainLossShortTerm: ytdRealizedShort,
    ytdRealizedGainLossLongTerm: ytdRealizedLong,
    ytdRealizedGainLossTotal: ytdRealizedShort + ytdRealizedLong,
    ytdIncomeTotal: ytdDividends + ytdInterest,
    ytdDividends,
    ytdInterest,
  }
})

const accountsSummary = computed(() => {
  return listedAccounts.value.map((account) => {
    const accountPositions = investmentPositions.value.filter((p) => p.accountId === account.id)
    const costBasis = accountPositions.reduce((s, p) => s + positionCost(p), 0)
    const marketValue = accountPositions.reduce((s, p) => s + p.marketValue, 0)
    const gain = accountPositions.reduce((s, p) => s + p.unrealizedGainLoss, 0)
    const gainPct = costBasis > 0 ? (gain / costBasis) * 100 : 0
    return {
      id: account.id,
      name: account.displayName,
      costBasis,
      cashBalance: account.cashBalance,
      cashNote: cashNote(account, dataStore.allTransactions),
      marketValue,
      gain,
      gainPct,
    }
  })
})

const incomeByYear = computed(() => {
  const records = dataStore.allIncome.filter((r) => (accountFilter.value ? r.accountId === accountFilter.value : investmentIds.value.has(r.accountId)))

  const byYear = new Map<number, Map<string, { dividends: number; interest: number }>>()
  for (const r of records) {
    if (!byYear.has(r.taxYear)) byYear.set(r.taxYear, new Map())
    const yearMap = byYear.get(r.taxYear)!
    if (!yearMap.has(r.accountId)) yearMap.set(r.accountId, { dividends: 0, interest: 0 })
    const entry = yearMap.get(r.accountId)!
    if (r.incomeType === TransactionType.Dividend) entry.dividends += r.amount
    if (r.incomeType === TransactionType.Interest) entry.interest += r.amount
  }

  return Array.from(byYear.entries())
    .sort(([a], [b]) => a - b)
    .map(([year, accounts]) => ({
      year,
      accounts: Array.from(accounts.entries())
        .map(([accountId, totals]) => ({
          accountName: accountNameById.value.get(accountId) ?? 'Unknown',
          dividends: totals.dividends,
          interest: totals.interest,
        }))
        .filter((a) => a.dividends > 0 || a.interest > 0),
    }))
})

const filteredAccounts = computed(() => {
  if (!accountFilter.value) return listedAccounts.value
  return listedAccounts.value.filter((a) => a.id === accountFilter.value)
})

/** History sums every account: hiding a closed one must not drop its balances from before it closed. */
const historyAccounts = computed(() => {
  if (!accountFilter.value) return allAccounts.value
  return allAccounts.value.filter((a) => a.id === accountFilter.value)
})

const portfolioValueChartData = computed(() => sumBalanceHistories(historyAccounts.value, cutoffDate(selectedTimeRange.value)))

const allocationChartData = computed(() => {
  return dataStore.allocation.map((slice) => ({
    label: slice.label,
    value: slice.marketValue,
  }))
})

function selectRange(range: TimeRange): void {
  dataStore.selectTimeRange(range)
}
</script>

<template>
  <div class="mx-auto w-full max-w-7xl space-y-6 px-4 py-4">
    <h1 class="sr-only">Investments</h1>
    <template v-if="!isUnlocked">
      <div class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-4 py-4">
        <p class="text-sm text-(--ui-text-muted)">Unlock your vault to view account and position data.</p>
        <UButton label="Go to vault" color="primary" size="xs" to="/" class="mt-2" />
      </div>
    </template>

    <template v-else>
      <DashboardOverview :summary="allAccountsSummary" />

      <DashboardFilters
        v-model:selected-account="selectedAccount"
        v-model:show-closed="showClosed"
        :account-items="accountItems"
        :closed-account-count="closedCount"
        :selected-time-range="selectedTimeRange"
        :time-range-options="timeRangeOptions"
        :is-syncing="marketStore.isSyncing"
        :sync-status="marketStore.syncStatus"
        :last-error="marketStore.lastError"
        @select-range="selectRange"
        @refresh="marketStore.refreshMarketData()"
      />

      <DashboardAccountsTable :accounts="accountsSummary" />

      <div class="grid gap-4 xl:grid-cols-2">
        <DashboardPortfolioChart :data="portfolioValueChartData" :time-range="selectedTimeRange" />
        <DashboardAllocationChart :data="allocationChartData" />
      </div>

      <div class="grid gap-4 xl:grid-cols-2">
        <DashboardBalancesChart :accounts="filteredAccounts" :time-range="selectedTimeRange" />
        <DashboardIncomeChart :data="incomeByYear" />
      </div>

      <div class="grid gap-4">
        <DashboardPerformanceChart :data="portfolioValueChartData" :time-range="selectedTimeRange" />
      </div>
    </template>
  </div>
</template>
