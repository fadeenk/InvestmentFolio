<script setup lang="ts">
import { computed, ref } from 'vue'
import { useNetWorthStore } from '~/stores/netWorth.store'
import type { BalanceEntry } from '~/stores/netWorth.store'
import { useUiStore } from '~/stores/ui'
import { useVaultStore } from '~/stores/vault.store'
import { VaultStatus } from '~/types/vault'
import { todayISO } from '~/utils/netWorth'

const vault = useVaultStore()
const store = useNetWorthStore()
const ui = useUiStore()

const isUnlocked = computed(() => vault.status === VaultStatus.UNLOCKED || vault.status === VaultStatus.SAVING)
const rows = computed(() => store.updateRows)
/** Assets whose newest value is older than the limit of their kind. */
const dueIds = computed(() => new Set(store.reminders.map((r) => r.assetId)))

const date = ref(todayISO())
/** Typed text per row key. A blank row means "no change". */
const inputs = ref<Record<string, string>>({})
const error = ref<string | null>(null)
const savedCount = ref<number | null>(null)

function parseValue(text: string): number {
  const stripped = text.replace(/[$,\s]/g, '')
  return stripped === '' ? Number.NaN : Number(stripped)
}

const changedCount = computed(() => Object.values(inputs.value).filter((t) => t.trim() !== '').length)

function ageLabel(ageDays: number | null): string {
  if (ageDays === null) return 'No value yet'
  if (ageDays === 0) return 'today'
  return ageDays === 1 ? '1 day old' : `${ageDays} days old`
}

function save(): void {
  error.value = null
  savedCount.value = null

  const entries: BalanceEntry[] = []
  for (const row of rows.value) {
    const text = (inputs.value[row.key] ?? '').trim()
    if (text === '') continue
    const value = parseValue(text)
    if (!Number.isFinite(value)) {
      error.value = `"${text}" is not a valid value for ${row.name}.`
      return
    }
    entries.push({ itemId: row.id, value })
  }

  if (entries.length === 0) {
    error.value = 'Type at least one new value.'
    return
  }

  try {
    savedCount.value = store.saveBalances(date.value, entries)
    inputs.value = {}
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Could not save the values.'
  }
}
</script>

<template>
  <div class="mx-auto w-full max-w-5xl space-y-4 px-4 py-4">
    <h1 class="sr-only">Update balances</h1>

    <template v-if="!isUnlocked">
      <div class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-4 py-4">
        <p class="text-sm text-(--ui-text-muted)">Unlock your vault to update balances.</p>
        <UButton label="Go to vault" color="primary" size="xs" to="/" class="mt-2" />
      </div>
    </template>

    <template v-else>
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 class="text-sm font-semibold text-(--ui-text)">Update balances</h2>
          <p class="text-xs text-(--ui-text-muted)">Type a new value for each item that changed. Leave the others blank.</p>
        </div>
        <div class="flex flex-wrap items-end gap-2">
          <label class="text-2xs flex flex-col gap-1 tracking-wide text-(--ui-text-muted) uppercase">
            Value date
            <UInput v-model="date" type="date" :max="todayISO()" size="xs" variant="outline" color="neutral" aria-label="Value date" />
          </label>
          <UButton label="Back" to="/net-worth" size="xs" color="neutral" variant="ghost" />
        </div>
      </div>

      <div class="overflow-hidden rounded-sm border border-(--ui-border)">
        <div class="overflow-x-auto">
          <table class="min-w-full text-xs">
            <thead>
              <tr class="border-b border-(--ui-border) bg-(--ui-bg-elevated)">
                <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Item</th>
                <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Owner</th>
                <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Last value</th>
                <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Age</th>
                <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">New value</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, i) in rows" :key="row.key" class="border-b border-(--ui-border)/60" :class="i % 2 === 1 ? 'bg-(--ui-bg-elevated)/30' : ''">
                <td class="px-3 py-2">
                  <p class="font-medium text-(--ui-text)">{{ row.name }}</p>
                  <p class="text-2xs text-(--ui-text-muted)">{{ row.kindLabel }}</p>
                </td>
                <td class="px-3 py-2 text-(--ui-text-muted)">{{ row.ownerName }}</td>
                <td class="px-3 py-2 text-right font-[var(--font-mono)] text-(--ui-text)">{{ row.lastValue === null ? '' : formatCurrency(row.lastValue) }}</td>
                <td class="px-3 py-2 text-(--ui-text-muted)">
                  {{ ageLabel(row.ageDays) }}<template v-if="row.lastDate"> ({{ ui.formatDate(row.lastDate) }})</template>
                  <span v-if="row.type === 'asset' && dueIds.has(row.id)" data-testid="due-badge" class="ml-1 font-semibold text-[var(--color-signal-red)]"
                    >Due</span
                  >
                </td>
                <td class="px-3 py-2 text-right">
                  <UInput
                    v-model="inputs[row.key]"
                    inputmode="decimal"
                    placeholder="No change"
                    size="xs"
                    variant="outline"
                    color="neutral"
                    class="w-36"
                    :aria-label="`New value for ${row.name}`"
                    @keydown.enter.prevent="save"
                  />
                </td>
              </tr>
              <tr v-if="rows.length === 0">
                <td colspan="5" class="px-3 py-6 text-center text-(--ui-text-muted)">
                  No typed assets or debts yet. Add one on the <NuxtLink to="/net-worth" class="underline">Net worth</NuxtLink> page.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <p
        v-if="error"
        role="alert"
        class="rounded-sm border border-[var(--color-signal-red)]/30 bg-[var(--color-signal-red)]/10 px-3 py-2 text-xs text-[var(--color-signal-red)]"
      >
        {{ error }}
      </p>
      <p v-if="savedCount !== null" role="status" class="text-xs text-[var(--color-accent-text)]">
        Saved {{ savedCount }} {{ savedCount === 1 ? 'value' : 'values' }} dated {{ ui.formatDate(date) }}.
      </p>

      <div class="flex flex-wrap gap-2">
        <UButton label="Save values" size="xs" color="primary" :disabled="rows.length === 0 || changedCount === 0" @click="save" />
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
    </template>
  </div>
</template>
