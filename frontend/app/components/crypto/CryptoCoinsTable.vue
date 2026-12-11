<script setup lang="ts">
import { useUiStore } from '~/stores/ui'
import type { CoinRow } from '~/stores/crypto.store'

defineProps<{
  coins: CoinRow[]
}>()

const emit = defineEmits<{ 'set-worthless': [symbol: string, worthless: boolean] }>()

const ui = useUiStore()

function priceLabel(coin: CoinRow): string {
  if (coin.price.worthless) return 'Worthless'
  if (coin.price.source === 'none') return 'No price yet'
  return formatCurrency(coin.price.price)
}

function priceNote(coin: CoinRow): string {
  if (coin.price.worthless || !coin.price.asOf) return ''
  const source = coin.price.source === 'trades' ? 'your own trades' : 'Yahoo'
  return coin.price.isOld ? `price is old (${ui.formatDate(coin.price.asOf)}, ${source})` : `${ui.formatDate(coin.price.asOf)}, ${source}`
}
</script>

<template>
  <section>
    <h2 class="text-2xs mb-2 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Coins held</h2>
    <div class="overflow-hidden rounded-sm border border-(--ui-border)">
      <div class="relative overflow-x-auto">
        <table class="min-w-full text-xs">
          <thead>
            <tr class="border-b border-(--ui-border) bg-(--ui-bg-elevated)">
              <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Coin</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Quantity</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Price</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Value</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Cost</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Gain or loss</th>
              <th scope="col" class="px-3 py-2"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="coin in coins" :key="coin.symbol" class="border-b border-(--ui-border)/60 transition-colors hover:bg-(--ui-bg-elevated)/50">
              <td class="px-3 py-2.5 font-medium text-(--ui-text)">{{ coin.symbol }}</td>
              <td class="px-3 py-2.5 text-right font-[var(--font-mono)] text-(--ui-text)">{{ formatQuantity(coin.quantity) }}</td>
              <td class="px-3 py-2.5 text-right">
                <p class="font-[var(--font-mono)] text-(--ui-text)">{{ priceLabel(coin) }}</p>
                <p
                  v-if="priceNote(coin)"
                  class="text-2xs"
                  :class="coin.price.isOld ? 'text-[var(--color-signal-red)]' : 'text-(--ui-text-muted)'"
                  :data-testid="coin.price.isOld ? 'price-old' : undefined"
                >
                  {{ priceNote(coin) }}
                </p>
              </td>
              <td class="px-3 py-2.5 text-right font-[var(--font-mono)] font-semibold text-(--ui-text)">{{ formatCurrency(coin.marketValue) }}</td>
              <td class="px-3 py-2.5 text-right font-[var(--font-mono)] text-(--ui-text-muted)">{{ formatCurrency(coin.costBasis) }}</td>
              <td class="px-3 py-2.5 text-right font-[var(--font-mono)]" :class="signClass(coin.marketValue - coin.costBasis)">
                {{ formatCurrency(coin.marketValue - coin.costBasis) }}
              </td>
              <td class="px-3 py-2.5 text-right">
                <UButton
                  :label="coin.price.worthless ? 'Has value' : 'Mark worthless'"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  :aria-label="`${coin.price.worthless ? 'Mark as having value' : 'Mark worthless'}: ${coin.symbol}`"
                  @click="emit('set-worthless', coin.symbol, !coin.price.worthless)"
                />
              </td>
            </tr>
            <tr v-if="coins.length === 0">
              <td colspan="7" class="px-3 py-6 text-center text-(--ui-text-muted)">No coins yet. Add a connection and press Sync.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </section>
</template>
