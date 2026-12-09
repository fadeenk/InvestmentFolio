<script setup lang="ts">
import { computed } from 'vue'
import { useCryptoStore } from '~/stores/crypto.store'
import { useUiStore } from '~/stores/ui'

const crypto = useCryptoStore()
const ui = useUiStore()

const LIMIT = 50
const shown = computed(() => crypto.transferPairs.slice(0, LIMIT))

function unlink(linkId: string): void {
  if (
    !window.confirm('Unlink this transfer? The coins that left then count as gone with no gain, and the coins that arrived count as a purchase at their price.')
  )
    return
  crypto.unlinkTransfer(linkId)
}
</script>

<template>
  <section v-if="crypto.transferPairs.length > 0" data-testid="transfers">
    <h2 class="text-2xs mb-2 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Transfers between your wallets</h2>
    <p class="mb-2 text-xs text-(--ui-text-muted)">
      Each transfer moves the cost and the purchase date of the coins to the other wallet, with no gain. Sync pairs them by coin, amount and time. Unlink a pair
      that is wrong.
    </p>
    <div class="overflow-hidden rounded-sm border border-(--ui-border)">
      <div class="overflow-x-auto">
        <table class="min-w-full text-xs">
          <tbody>
            <tr v-for="pair in shown" :key="pair.linkId" class="border-b border-(--ui-border)/60">
              <td class="px-3 py-2 text-(--ui-text-muted)">{{ ui.formatDate(pair.date) }}</td>
              <td class="px-3 py-2 font-medium text-(--ui-text)">
                {{ formatQuantity(pair.quantity) }} {{ pair.symbol
                }}<template v-if="pair.toSymbol !== pair.symbol"> &rarr; {{ formatQuantity(pair.toQuantity) }} {{ pair.toSymbol }} (coin migration)</template>
              </td>
              <td class="px-3 py-2 text-(--ui-text)">{{ pair.fromName }} &rarr; {{ pair.toName }}</td>
              <td class="px-3 py-2 text-right">
                <UButton
                  label="Unlink"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  :aria-label="`Unlink the transfer of ${formatQuantity(pair.quantity)} ${pair.symbol} on ${pair.date}`"
                  @click="unlink(pair.linkId)"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
    <p v-if="crypto.transferPairs.length > LIMIT" class="mt-1 text-xs text-(--ui-text-muted)">
      Showing the newest {{ LIMIT }} of {{ crypto.transferPairs.length }}.
    </p>
  </section>
</template>
