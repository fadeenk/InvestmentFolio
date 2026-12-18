<script setup lang="ts">
import { computed } from 'vue'
import { useCryptoStore } from '~/stores/crypto.store'
import type { ConnectionResult } from '~/stores/crypto.store'
import { useVaultStore } from '~/stores/vault.store'
import { VaultStatus } from '~/types/vault'

const vault = useVaultStore()
const crypto = useCryptoStore()

const isUnlocked = computed(() => vault.status === VaultStatus.UNLOCKED || vault.status === VaultStatus.SAVING)
const canSync = computed(() => crypto.connections.length > 0 && !crypto.isSyncing)

function skippedText(result: ConnectionResult): string {
  const entries = Object.entries(result.skipped)
  if (entries.length === 0) return ''
  return `, skipped ${entries.map(([reason, count]) => `${count} ${reason}`).join(', ')}`
}

async function refreshPrices(): Promise<void> {
  await crypto.refreshPrices()
}
</script>

<template>
  <div class="mx-auto w-full max-w-7xl space-y-6 px-4 py-4">
    <h1 class="sr-only">Crypto</h1>

    <template v-if="!isUnlocked">
      <div class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-4 py-4">
        <p class="text-sm text-(--ui-text-muted)">Unlock your vault to see your crypto.</p>
        <UButton label="Go to vault" color="primary" size="xs" to="/" class="mt-2" />
      </div>
    </template>

    <template v-else>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="text-xs text-(--ui-text-muted)">
          Sync reads new records from Coinbase and Etherscan. Each key is used only in this browser and sent through the Worker, which keeps nothing.
        </p>
        <div class="flex flex-wrap gap-2">
          <UButton
            :label="crypto.isSyncing ? 'Syncing…' : 'Sync'"
            icon="i-lucide-refresh-cw"
            size="xs"
            color="primary"
            :disabled="!canSync"
            @click="crypto.syncAll()"
          />
          <UButton
            :label="crypto.isRefreshingPrices ? 'Reading prices…' : 'Refresh prices'"
            icon="i-lucide-trending-up"
            size="xs"
            color="neutral"
            variant="outline"
            :disabled="crypto.isRefreshingPrices || crypto.isSyncing"
            @click="refreshPrices"
          />
          <UButton label="Tax report" icon="i-lucide-file-text" size="xs" color="neutral" variant="outline" to="/crypto/tax" />
        </div>
      </div>

      <p v-if="crypto.progress" class="text-xs text-(--ui-text-muted)" role="status">{{ crypto.progress }}</p>
      <p
        v-if="crypto.lastError"
        role="alert"
        class="rounded-sm border border-[var(--color-signal-red)]/30 bg-[var(--color-signal-red)]/10 px-3 py-2 text-xs text-[var(--color-signal-red)]"
      >
        {{ crypto.lastError }}
      </p>

      <section v-if="crypto.lastResult" class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-3" data-testid="sync-result">
        <h2 class="text-2xs mb-2 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Last Sync</h2>
        <ul class="space-y-1 text-xs text-(--ui-text)">
          <li v-for="result in crypto.lastResult.connections" :key="result.connectionId">
            {{ result.accountName }} ({{ result.provider }}):
            <template v-if="result.error">failed. {{ result.error }}</template>
            <template v-else>
              {{ result.added }} added, {{ result.duplicates }} already in the file<template v-if="result.updated > 0">, {{ result.updated }} updated</template
              >{{ skippedText(result) }}<template v-if="result.uncategorized > 0">, {{ result.uncategorized }} uncategorized: check</template
              ><template v-if="result.withoutPrice > 0">, {{ result.withoutPrice }} with no USD price</template>
            </template>
          </li>
        </ul>
        <p v-if="crypto.lastResult.transfersLinked > 0" class="mt-2 text-xs text-(--ui-text-muted)">
          {{ crypto.lastResult.transfersLinked }} transfer(s) between your own wallets were matched. They move cost and have no gain.
        </p>
        <p v-if="crypto.lastResult.priceFailedCoins.length > 0" class="mt-2 text-xs text-[var(--color-signal-red)]">
          Could not read the price of {{ crypto.lastResult.priceFailedCoins.join(', ') }} (a rate limit or a network error). Press Sync again.
        </p>
        <p v-if="crypto.lastResult.unlistedCoins.length > 0" class="mt-2 text-xs text-(--ui-text-muted)">
          Yahoo has no price for {{ crypto.lastResult.unlistedCoins.join(', ') }}. They use the prices of your own trades.
        </p>
      </section>

      <section v-if="crypto.warnings.length > 0" class="rounded-sm border border-(--ui-border) px-3 py-3" data-testid="warnings">
        <h2 class="text-2xs mb-2 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Check these records</h2>
        <ul class="list-disc space-y-1 pl-4 text-xs text-(--ui-text)">
          <li v-for="warning in crypto.warnings.slice(0, 20)" :key="warning.transactionId">{{ warning.message }}</li>
        </ul>
        <p v-if="crypto.warnings.length > 20" class="mt-1 text-xs text-(--ui-text-muted)">And {{ crypto.warnings.length - 20 }} more.</p>
      </section>

      <CryptoUncategorized />

      <CryptoCoinsTable :coins="crypto.coins" @set-worthless="crypto.setWorthless" />

      <CryptoTransfers />

      <CryptoConnections />
    </template>
  </div>
</template>
