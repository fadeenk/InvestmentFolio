<script setup lang="ts">
import { computed } from 'vue'
import { useCryptoStore } from '~/stores/crypto.store'
import { useSyncStore } from '~/stores/sync.store'
import { useVaultStore } from '~/stores/vault.store'
import { VaultStatus } from '~/types/vault'
import type { ConnectionResult } from '~/utils/exchangeRecords'

const vault = useVaultStore()
const crypto = useCryptoStore()
const sync = useSyncStore()

const isUnlocked = computed(() => vault.status === VaultStatus.UNLOCKED || vault.status === VaultStatus.SAVING)
const result = computed(() => sync.lastExchangeResult)

function skippedText(connection: ConnectionResult): string {
  const entries = Object.entries(connection.skipped)
  if (entries.length === 0) return ''
  return `, skipped ${entries.map(([reason, count]) => `${count} ${reason}`).join(', ')}`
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
        <UButton label="Tax report" icon="i-lucide-file-text" size="xs" color="neutral" variant="outline" to="/crypto/tax" />
      </div>

      <section v-if="result" class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-3" data-testid="sync-result">
        <h2 class="text-2xs mb-2 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Last Sync</h2>
        <ul class="space-y-1 text-xs text-(--ui-text)">
          <li v-for="row in result.connections" :key="row.connectionId">
            {{ row.accountName }} ({{ row.provider }}):
            <template v-if="row.error">failed. {{ row.error }}</template>
            <template v-else>
              {{ row.added }} added, {{ row.duplicates }} already in the file<template v-if="row.updated > 0">, {{ row.updated }} updated</template
              >{{ skippedText(row) }}<template v-if="row.uncategorized > 0">, {{ row.uncategorized }} uncategorized: check</template
              ><template v-if="row.withoutPrice > 0">, {{ row.withoutPrice }} with no USD price</template>
            </template>
          </li>
        </ul>
        <p v-if="result.transfersLinked > 0" class="mt-2 text-xs text-(--ui-text-muted)">
          {{ result.transfersLinked }} transfer(s) between your own wallets were matched. They move cost and have no gain.
        </p>
        <p v-if="result.priceFailedCoins.length > 0" class="mt-2 text-xs text-[var(--color-signal-red)]">
          Could not read the price of {{ result.priceFailedCoins.join(', ') }} (a rate limit or a network error). Press "Try again" at the top.
        </p>
        <p v-if="result.unlistedCoins.length > 0" class="mt-2 text-xs text-(--ui-text-muted)">
          Yahoo has no price for {{ result.unlistedCoins.join(', ') }}. They use the prices of your own trades.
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
