<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useMetalsStore } from '~/stores/metals.store'
import { useNetWorthStore } from '~/stores/netWorth.store'
import { useUiStore } from '~/stores/ui'
import { useVaultStore } from '~/stores/vault.store'
import { VaultStatus } from '~/types/vault'
import { KIND_ORDER } from '~/utils/assetKinds'
import { buildInsurance } from '~/utils/insurance'
import { explainTotals } from '~/utils/totalsExplained'
import { buildJewelry, goldPricePerGram, isJewelry, silverPricePerGram } from '~/utils/jewelry'
import { METAL_LABELS } from '~/utils/metals'
import { buildNetWorthSeries, earliestDataDate, todayISO } from '~/utils/netWorth'
import type { AssetLine } from '~/utils/netWorth'
import { buildNetWorthChange, nearestDate, presetRange } from '~/utils/netWorthChange'
import type { DateRange, PresetKey } from '~/utils/netWorthChange'

const vault = useVaultStore()
const store = useNetWorthStore()
const metals = useMetalsStore()
const ui = useUiStore()

const isUnlocked = computed(() => vault.status === VaultStatus.UNLOCKED || vault.status === VaultStatus.SAVING)
const snapshot = computed(() => store.snapshot)

function byKindThenName(a: AssetLine, b: AssetLine): number {
  return KIND_ORDER.indexOf(a.asset.kind) - KIND_ORDER.indexOf(b.asset.kind) || a.asset.displayName.localeCompare(b.asset.displayName)
}

// Jewelry has its own section, held and sold items both.
const jewelry = computed(() => buildJewelry(snapshot.value.assets))
const goldPerGram = computed(() => goldPricePerGram(vault.payload?.priceHistory))
const silverPerGram = computed(() => silverPricePerGram(vault.payload?.priceHistory))
const hasJewelry = computed(() => jewelry.value.rows.length > 0)
const countedAssets = computed(() => snapshot.value.assets.filter((l) => !l.isClosed && !l.belowTotal && !isJewelry(l.asset)).sort(byKindThenName))
const belowTotalAssets = computed(() => snapshot.value.assets.filter((l) => !l.isClosed && l.belowTotal).sort(byKindThenName))
const openDebts = computed(() => snapshot.value.debts.filter((l) => !l.isClosed))
const closedAssets = computed(() => snapshot.value.assets.filter((l) => l.isClosed && !isJewelry(l.asset)))
const closedDebts = computed(() => snapshot.value.debts.filter((l) => l.isClosed))
const explained = computed(() => explainTotals(snapshot.value))
const insuranceRows = computed(() => buildInsurance(snapshot.value.assets, vault.payload?.insuranceLimits ?? {}))
const insuranceOver = computed(() => insuranceRows.value.filter((r) => r.over > 0).length)

function setInsuranceLimit(key: string, limit: number | null): void {
  vault.mutatePayload((p) => {
    const { [key]: _removed, ...rest } = p.insuranceLimits
    p.insuranceLimits = limit === null ? rest : { ...rest, [key]: limit }
  })
}

const isEmpty = computed(() => snapshot.value.assets.length === 0 && snapshot.value.debts.length === 0)

type ViewMode = 'market' | 'after-tax'
const viewMode = ref<ViewMode>('market')
const isAfterTax = computed(() => viewMode.value === 'after-tax' && store.afterTax !== null)
const afterTax = computed(() => store.afterTax)
const afterTaxRows = computed(() => (afterTax.value?.rows ?? []).filter((r) => !r.belowTotal))
const shown = computed(() => {
  const result = afterTax.value
  if (isAfterTax.value && result) {
    return { netWorth: result.afterTaxNetWorth, investable: result.afterTaxInvestable, assetTotal: result.afterTaxAssetTotal }
  }
  return { netWorth: snapshot.value.netWorth, investable: snapshot.value.investable, assetTotal: snapshot.value.assetTotal }
})

// See what changed between two dates.
const changePreset = ref<PresetKey | 'custom'>('2w')
const customRange = ref<DateRange | null>(null)
// One point a day for the last year or so, so the dates the strip compares are points on the chart line.
const CHART_POINTS = 400
const chartPoints = computed(() => buildNetWorthSeries(store.input, todayISO(), CHART_POINTS))
const change = computed(() => {
  const today = todayISO()
  const range =
    changePreset.value === 'custom' && customRange.value
      ? customRange.value
      : presetRange(changePreset.value === 'custom' ? '2w' : changePreset.value, today, earliestDataDate(store.input))
  return buildNetWorthChange(store.input, range, today)
})
// The after-tax view has no Change column, and an item under the total never moves Net worth.
const tableChanges = computed(() => (!isAfterTax.value && change.value.status === 'ok' ? change.value.byKey : null))

function selectPreset(key: PresetKey): void {
  changePreset.value = key
  customRange.value = null
}

function onChartRange(range: { from: number; to: number }): void {
  const dates = chartPoints.value.map((p) => p.date)
  const from = nearestDate(dates, range.from)
  const to = nearestDate(dates, range.to)
  if (!from || !to || from >= to) return
  customRange.value = { from, to }
  changePreset.value = 'custom'
}

// Metal prices are read when the page opens (once a day), and on demand.
watch(
  isUnlocked,
  (unlocked) => {
    if (unlocked) void metals.refreshIfDue()
  },
  { immediate: true },
)
const newestMetalClose = computed(() => {
  const dates = metals.held.map((m) => metals.newestClose(m)).filter((d): d is string => d !== null)
  return dates.length === 0 ? null : dates.reduce((min, d) => (d < min ? d : min))
})

const metalStatus = computed(() => {
  const names = metals.held.map((m) => METAL_LABELS[m]).join(' and ')
  // A held metal with no saved price must not hide behind the date of the other one.
  const allPriced = metals.held.every((m) => metals.newestClose(m) !== null)
  return newestMetalClose.value && allPriced
    ? `${names} prices from Yahoo, newest close ${ui.formatDate(newestMetalClose.value)}.`
    : `${names} prices from Yahoo: none saved yet for every metal.`
})

const formOpen = ref(false)
const formMode = ref<'asset' | 'debt'>('asset')
const formItemId = ref<string | null>(null)
const formJewelry = ref(false)

function openForm(mode: 'asset' | 'debt', itemId: string | null = null, jewelryPreset = false): void {
  formMode.value = mode
  formItemId.value = itemId
  formJewelry.value = jewelryPreset
  formOpen.value = true
}
</script>

<template>
  <div class="mx-auto w-full max-w-7xl space-y-6 px-4 py-4">
    <h1 class="sr-only">Net worth</h1>

    <template v-if="!isUnlocked">
      <div class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-4 py-4">
        <p class="text-sm text-(--ui-text-muted)">Unlock your vault to view your net worth.</p>
        <UButton label="Go to vault" color="primary" size="xs" to="/" class="mt-2" />
      </div>
    </template>

    <template v-else>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <NetWorthSummary
          :net-worth="shown.netWorth"
          :investable="shown.investable"
          :asset-total="shown.assetTotal"
          :debt-total="snapshot.debtTotal"
          :below-total="snapshot.belowTotal"
          :after-tax="isAfterTax"
          :explained="explained"
          :insurance-over="insuranceOver"
        />
        <div class="flex flex-wrap gap-2">
          <div role="group" aria-label="Value view" class="flex gap-1">
            <UButton
              label="Market value"
              size="xs"
              color="neutral"
              :variant="viewMode === 'market' ? 'solid' : 'outline'"
              :aria-pressed="viewMode === 'market'"
              @click="viewMode = 'market'"
            />
            <UButton
              label="After tax"
              size="xs"
              color="neutral"
              :variant="viewMode === 'after-tax' ? 'solid' : 'outline'"
              :aria-pressed="viewMode === 'after-tax'"
              @click="viewMode = 'after-tax'"
            />
          </div>
          <UButton label="Update balances" icon="i-lucide-refresh-cw" size="xs" color="primary" to="/net-worth/update" />
          <UButton label="Add asset" icon="i-lucide-plus" size="xs" color="neutral" variant="outline" @click="openForm('asset')" />
          <UButton label="Add debt" icon="i-lucide-plus" size="xs" color="neutral" variant="outline" @click="openForm('debt')" />
          <!-- The Jewelry section has this button once a piece exists. -->
          <UButton
            v-if="!hasJewelry"
            label="Add jewelry"
            icon="i-lucide-plus"
            size="xs"
            color="neutral"
            variant="outline"
            @click="openForm('asset', null, true)"
          />
        </div>
      </div>

      <div v-if="isEmpty" class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-4 py-4">
        <p class="text-sm text-(--ui-text)">No assets or debts yet.</p>
        <p class="mt-1 text-xs text-(--ui-text-muted)">
          Add a property, a vehicle or a loan here. Add investment and cash accounts in
          <NuxtLink to="/settings" class="underline">Settings</NuxtLink>.
        </p>
      </div>

      <NetWorthChange v-if="!isEmpty" :change="change" :preset="changePreset" :after-tax-view="isAfterTax" @select="selectPreset" @reset="selectPreset('2w')" />

      <NetWorthReminders v-if="store.reminders.length > 0" :reminders="store.reminders" />

      <div v-if="metals.held.length > 0" data-testid="metal-prices" class="flex flex-wrap items-center gap-3 text-xs text-(--ui-text-muted)">
        <span>{{ metalStatus }}</span>
        <UButton label="Refresh metal prices" size="xs" color="neutral" variant="outline" :loading="metals.isRefreshing" @click="metals.refreshPrices()" />
        <span v-if="metals.lastError" role="alert" class="text-[var(--color-signal-red)]">{{ metals.lastError }}</span>
      </div>

      <NetWorthChart :points="chartPoints" @range-selected="onChartRange($event)" />

      <NetWorthAfterTaxTable
        v-if="isAfterTax && afterTax"
        title="Assets after tax and sale costs"
        :rows="afterTaxRows"
        :asset-total="afterTax.assetTotal"
        :total-tax="afterTax.totalTax"
        :after-tax-total="afterTax.afterTaxAssetTotal"
      />
      <NetWorthAssetsTable
        v-else-if="countedAssets.length > 0 || !hasJewelry"
        title="Assets"
        :lines="countedAssets"
        :changes="tableChanges"
        grouped
        empty-text="No assets counted yet."
        @edit="openForm('asset', $event)"
      />

      <NetWorthJewelryTable
        v-if="hasJewelry"
        :section="jewelry"
        :gold-per-gram="goldPerGram"
        :silver-per-gram="silverPerGram"
        @edit="openForm('asset', $event)"
        @add="openForm('asset', null, true)"
      />

      <NetWorthInsuranceTable v-if="insuranceRows.length > 0" :rows="insuranceRows" @set-limit="setInsuranceLimit" />

      <NetWorthDebtsTable v-if="openDebts.length > 0" title="Debts" :lines="openDebts" :changes="tableChanges" @edit="openForm('debt', $event)" />

      <NetWorthAssetsTable
        v-if="belowTotalAssets.length > 0"
        title="Under the total (not counted in net worth)"
        :lines="belowTotalAssets"
        @edit="openForm('asset', $event)"
      />

      <NetWorthAssetsTable
        v-if="closedAssets.length > 0"
        title="Closed assets"
        :lines="closedAssets"
        :changes="tableChanges"
        @edit="openForm('asset', $event)"
      />
      <NetWorthDebtsTable v-if="closedDebts.length > 0" title="Closed debts" :lines="closedDebts" :changes="tableChanges" @edit="openForm('debt', $event)" />

      <NetWorthItemForm v-model:open="formOpen" :mode="formMode" :item-id="formItemId" :jewelry="formJewelry" />
    </template>
  </div>
</template>
