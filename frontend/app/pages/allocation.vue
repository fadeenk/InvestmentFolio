<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSyncStore } from '~/stores/sync.store'
import { useUiStore } from '~/stores/ui'
import { useVaultStore } from '~/stores/vault.store'
import { VaultStatus } from '~/types/vault'
import { buildBreakdowns } from '~/utils/allocation'
import { formatCurrency } from '~/utils/format'

const vault = useVaultStore()
const sync = useSyncStore()
const ui = useUiStore()

const isUnlocked = computed(() => vault.status === VaultStatus.UNLOCKED || vault.status === VaultStatus.SAVING)
const investableOnly = ref(false)

const breakdowns = computed(() => (vault.payload ? buildBreakdowns(vault.payload, { investableOnly: investableOnly.value }) : null))
const needsClass = computed(() => (breakdowns.value?.funds ?? []).filter((f) => f.unclassifiedValue >= 0.5))

const dataLine = computed(() => {
  const oldest = breakdowns.value?.oldestFundData
  if (sync.sources.some((source) => source.id === 'funds' && source.state === 'reading')) return 'Reading fund data…'
  if (!oldest) return 'No fund data yet. Press Sync at the top to read it from Yahoo.'
  return `Fund data as of ${ui.formatDate(oldest.slice(0, 10))} (the oldest in use). A Sync reads it again after 30 days.`
})
</script>

<template>
  <div class="mx-auto w-full max-w-7xl space-y-6 px-4 py-4">
    <h1 class="sr-only">Allocation</h1>

    <template v-if="!isUnlocked || !breakdowns">
      <div class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-4 py-4">
        <p class="text-sm text-(--ui-text-muted)">Unlock your vault to see your allocation.</p>
        <UButton label="Go to vault" color="primary" size="xs" to="/" class="mt-2" />
      </div>
    </template>

    <template v-else>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p class="text-sm font-bold text-(--ui-text)" data-testid="allocation-total">{{ formatCurrency(breakdowns.total) }}</p>
          <p class="text-xs text-(--ui-text-muted)" data-testid="fund-data-line">{{ dataLine }}</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <UButton
            label="All counted assets"
            size="xs"
            color="neutral"
            :variant="investableOnly ? 'outline' : 'solid'"
            data-testid="filter-all"
            @click="investableOnly = false"
          />
          <UButton
            label="Investable assets only"
            size="xs"
            color="neutral"
            :variant="investableOnly ? 'solid' : 'outline'"
            data-testid="filter-investable"
            @click="investableOnly = true"
          />
          <UButton
            v-if="vault.hasUnsavedChanges"
            label="Save vault now"
            icon="i-lucide-save"
            size="xs"
            color="neutral"
            variant="outline"
            :loading="vault.isSaving"
            @click="vault.saveVault()"
          />
        </div>
      </div>

      <div
        v-if="needsClass.length > 0 || breakdowns.unclassifiedValue >= 0.5"
        class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-4 py-3"
        data-testid="needs-class"
      >
        <p class="text-sm text-(--ui-text)">{{ formatCurrency(breakdowns.unclassifiedValue) }} has no class yet.</p>
        <p v-if="needsClass.length > 0" class="mt-1 text-xs text-(--ui-text-muted)">
          Press Sync at the top, or edit these holdings below:
          <span v-for="(fund, i) in needsClass" :key="fund.symbol" class="font-[var(--font-mono)] text-(--ui-text)">
            {{ i > 0 ? ', ' : '' }}{{ fund.symbol }}
          </span>
        </p>
        <p v-else class="mt-1 text-xs text-(--ui-text-muted)">
          This is the value of investment accounts that have no positions. Import the positions, or the value stays unclassified.
        </p>
      </div>

      <div v-if="breakdowns.total <= 0" class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-4 py-4">
        <p class="text-sm text-(--ui-text)">No assets to break down yet.</p>
      </div>

      <div v-else class="grid gap-4 lg:grid-cols-2">
        <AllocationBreakdownCard title="Asset class" :rows="breakdowns.assetClass" test-id="class" />
        <AllocationBreakdownCard title="Tax treatment" :rows="breakdowns.tax" test-id="tax" />
        <AllocationBreakdownCard title="Liquidity" :rows="breakdowns.liquidity" test-id="liquidity" />
        <AllocationBreakdownCard title="Owner" :rows="breakdowns.owner" test-id="owner" />
        <AllocationBreakdownCard
          title="Stock region"
          :rows="breakdowns.region"
          :note="`US and international stocks: ${formatCurrency(breakdowns.stockTotal)}`"
          test-id="region"
        />
        <AllocationBreakdownCard title="Company size" :rows="breakdowns.size" :note="`Of ${formatCurrency(breakdowns.stockTotal)} in stocks`" test-id="size" />
        <AllocationBreakdownCard title="Sector" :rows="breakdowns.sector" :note="`Of ${formatCurrency(breakdowns.stockTotal)} in stocks`" test-id="sector" />
        <AllocationHeldTable :groups="breakdowns.held" />
      </div>

      <AllocationFundsTable :funds="breakdowns.funds" />
    </template>
  </div>
</template>
