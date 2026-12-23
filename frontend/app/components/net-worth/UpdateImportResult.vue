<script setup lang="ts">
import { computed } from 'vue'
import type { ImportResult } from '~/composables/useUpdateSave'
import { useImportStore } from '~/stores/import.store'
import { useNetWorthStore } from '~/stores/netWorth.store'
import { useSyncStore } from '~/stores/sync.store'
import { useUiStore } from '~/stores/ui'
import { useVaultStore } from '~/stores/vault.store'
import { yahooSymbolFor } from '~/utils/cryptoPrices'
import { checkText, fileCounts, moveText } from '~/utils/importText'
import { formatSignedCurrency } from '~/utils/updateImpact'

/** What the bank files of the last save did. The values of now are live, so a Sync that ends later corrects them. */
const props = defineProps<{ result: ImportResult }>()

const vault = useVaultStore()
const store = useNetWorthStore()
const sync = useSyncStore()
const imports = useImportStore()
const ui = useUiStore()

const MAX_ERRORS = 5

const files = computed(() =>
  props.result.files.map((file) => {
    const isIn = file.state === 'ready'
    return {
      id: file.id,
      name: file.name,
      isIn,
      text: isIn ? `${fileCounts(file).join(', ')}. In ${file.accounts.map((account) => account.displayName).join(' and ')}.` : file.reasons.join(' '),
      errors: file.rowErrors,
      moves: file.moves,
    }
  }),
)

const balances = computed(() => {
  const now = new Map(vault.accounts.map((account) => [account.id, account.currentBalance]))
  return props.result.balances.flatMap((row) => {
    const value = now.get(row.id)
    return value === undefined ? [] : [{ ...row, now: value, change: value - row.before }]
  })
})

const netWorthChange = computed(() => store.netWorth - props.result.netWorthBefore)

const unpriced = computed(() => {
  const closes = vault.payload?.priceHistory ?? {}
  return props.result.symbols.filter((symbol) => !closes[symbol]?.length && !closes[yahooSymbolFor(symbol)]?.length)
})
const priceNote = computed(() => {
  if (sync.isRunning) return 'The Sync reads it now.'
  return sync.isOnline ? 'Press Sync to try again.' : 'A Sync reads it when this device is online.'
})

const warnings = computed(() => {
  const names = new Set([...props.result.changes, ...props.result.files.flatMap((file) => file.moves)].map((move) => move.name))
  for (const file of props.result.files) for (const { name } of file.questions) names.add(name)
  return [...names].flatMap((name) => {
    const check = imports.checks[name]
    const text = check ? checkText(check, ui.formatDate) : null
    return text?.isWarning ? [{ name, text: text.text }] : []
  })
})
const standIns = computed(() => [...new Set(props.result.files.flatMap((file) => (file.state === 'ready' ? file.needStandIn : [])))])
</script>

<template>
  <div class="mt-2 space-y-2 rounded-sm border border-(--ui-border) bg-(--ui-bg) p-3 text-xs" data-testid="import-result" role="region" aria-label="Last save">
    <p class="font-semibold text-(--ui-text)">What the last save did</p>

    <ul class="space-y-1.5">
      <li v-for="file in files" :key="file.id" data-testid="result-file">
        <p class="break-words" :class="file.isIn ? 'text-(--ui-text)' : 'text-[var(--color-signal-red)]'">
          <span class="font-medium break-all">{{ file.name }}</span
          >: <template v-if="!file.isIn">not saved. </template>{{ file.text }}
        </p>
        <p v-for="move in file.moves" :key="move.name" class="break-words text-(--ui-text-muted)">{{ moveText(move, true) }}</p>
        <ul v-if="file.errors.length > 0" class="text-[var(--color-signal-red)]">
          <li v-for="error in file.errors.slice(0, MAX_ERRORS)" :key="error" class="break-words">Not imported: {{ error }}</li>
          <li v-if="file.errors.length > MAX_ERRORS">and {{ file.errors.length - MAX_ERRORS }} more</li>
        </ul>
      </li>
      <li v-for="move in result.changes" :key="move.name" class="break-words text-(--ui-text)" data-testid="result-change">{{ moveText(move, true) }}</li>
    </ul>

    <dl class="space-y-1 border-t border-(--ui-border)/60 pt-2 font-[var(--font-mono)] text-(--ui-text)">
      <div class="flex justify-end text-(--ui-text-muted)"><dt class="font-sans">Before the save → now</dt></div>
      <div v-for="row in balances" :key="row.id" class="flex flex-wrap justify-between gap-x-4" data-testid="result-balance">
        <dt class="min-w-0 font-sans break-words">{{ row.name }}</dt>
        <dd>{{ formatCurrency(row.before) }} → {{ formatCurrency(row.now) }} ({{ formatSignedCurrency(row.change) }})</dd>
      </div>
      <div class="flex flex-wrap justify-between gap-x-4 font-semibold" data-testid="result-net-worth">
        <dt class="font-sans">Net worth</dt>
        <dd>{{ formatCurrency(result.netWorthBefore) }} → {{ formatCurrency(store.netWorth) }} ({{ formatSignedCurrency(netWorthChange) }})</dd>
      </div>
    </dl>

    <p v-if="unpriced.length > 0" class="text-[var(--color-signal-amber)]" data-testid="result-unpriced">
      No price yet for {{ unpriced.join(', ') }}. {{ unpriced.length === 1 ? 'It counts' : 'They count' }} at cost until then. {{ priceNote }}
    </p>
    <p v-for="warning in warnings" :key="warning.name" class="break-words text-[var(--color-signal-amber)]">
      {{ warning.name }}: {{ warning.text }} You can change it in the list of tickers below.
    </p>
    <p v-if="standIns.length > 0" class="text-[var(--color-signal-amber)]">
      No stand-in fund is known for {{ standIns.join(', ') }}. Set one on the <NuxtLink to="/allocation" class="underline">Allocation</NuxtLink> page.
    </p>
  </div>
</template>
