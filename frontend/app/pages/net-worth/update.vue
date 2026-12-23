<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import UpdateBankFiles from '~/components/net-worth/UpdateBankFiles.vue'
import UpdateFundList from '~/components/net-worth/UpdateFundList.vue'
import UpdateImportResult from '~/components/net-worth/UpdateImportResult.vue'
import UpdateSaveBar from '~/components/net-worth/UpdateSaveBar.vue'
import UpdateSources from '~/components/net-worth/UpdateSources.vue'
import UpdateValueInput from '~/components/net-worth/UpdateValueInput.vue'
import { useUpdateEntries } from '~/composables/useUpdateEntries'
import { useUpdateSave } from '~/composables/useUpdateSave'
import { useImportStore } from '~/stores/import.store'
import { useNetWorthStore } from '~/stores/netWorth.store'
import { useUiStore } from '~/stores/ui'
import { useVaultStore } from '~/stores/vault.store'
import { VaultStatus } from '~/types/vault'
import { todayISO } from '~/utils/netWorth'
import type { UpdateRow } from '~/utils/netWorth'
import { splitPastedValues } from '~/utils/valueInput'

const vault = useVaultStore()
const store = useNetWorthStore()
const imports = useImportStore()
const ui = useUiStore()

const isUnlocked = computed(() => vault.status === VaultStatus.UNLOCKED || vault.status === VaultStatus.SAVING)
const rows = computed(() => store.updateRows)
/** Assets whose newest value is older than the limit of their kind. */
const dueIds = computed(() => new Set(store.reminders.map((r) => r.assetId)))

function isDue(row: UpdateRow): boolean {
  return row.type === 'asset' && dueIds.value.has(row.id)
}

/** Old values come first. The order is otherwise kept. */
const shownRows = computed(() => [...rows.value.filter(isDue), ...rows.value.filter((r) => !isDue(r))])

const date = ref(todayISO())
/** Typed text per row key. A blank row means "no change". */
const inputs = ref<Record<string, string>>({})

const { errorFor, hintFor, entries, invalidCount, typedCount, change, netWorthNow } = useUpdateEntries(rows, inputs, date)

function ageLabel(ageDays: number | null): string {
  if (ageDays === null) return 'No value yet'
  if (ageDays === 0) return 'today'
  return ageDays === 1 ? '1 day old' : `${ageDays} days old`
}

// ── Save the bank files, the values and the file in one move ────────────────────

const {
  saving,
  outcome,
  blockers,
  readyFiles,
  canSave: canSaveUpdate,
  saveUpdate: saveValuesAndFile,
} = useUpdateSave({
  entries,
  change,
  date,
  invalidCount,
  typedCount,
  clearInputs: () => {
    inputs.value = {}
  },
})

const leftOut = computed(() => (imports.plan?.files ?? []).filter((file) => file.state === 'rejected' || file.state === 'no-account').map((file) => file.name))
/** What the bank files of the last save did, also when only the file on disk is behind. */
const imported = computed(() => (outcome.value?.kind === 'saved' ? outcome.value.imported : (outcome.value?.kept?.imported ?? null)))

async function saveUpdate(): Promise<void> {
  pasteNote.value = null
  pastedKeys.value = new Set()
  await saveValuesAndFile()
  // The button is disabled after a save: keep the keyboard on the result.
  await nextTick()
  document.getElementById('update-save-status')?.focus()
}

// ── Keyboard and paste ──────────────────────────────────────────────────────────

interface FieldHandle {
  focus: () => void
}
const fields: (FieldHandle | null)[] = []

function setField(index: number, el: unknown): void {
  fields[index] = typeof el === 'object' && el !== null && 'focus' in el ? (el as FieldHandle) : null
}

function focusRow(index: number): void {
  fields[index]?.focus()
}

function onKeydown(event: KeyboardEvent, index: number): void {
  if (event.key === 'Enter') {
    if (event.isComposing) return
    event.preventDefault()
    if (event.shiftKey) focusRow(index - 1)
    else if (index + 1 < shownRows.value.length) focusRow(index + 1)
    else document.getElementById('update-save-button')?.focus()
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    focusRow(index + (event.key === 'ArrowDown' ? 1 : -1))
  }
}

const pasteNote = ref<string | null>(null)
/** Rows filled by a paste: they show how far each value is from the last one. */
const pastedKeys = ref<Set<string>>(new Set())

function changeFromLast(row: UpdateRow): number | null {
  const entry = entries.value.find((e) => e.itemId === row.id)
  if (!entry || row.lastValue === null || row.lastValue === 0) return null
  return ((entry.value - row.lastValue) / Math.abs(row.lastValue)) * 100
}

/** The hint under a field. A pasted value also shows its change from the last value, so a paste into the wrong row stands out. */
function rowHint(row: UpdateRow): string | null {
  const base = hintFor(row.key)
  const pct = pastedKeys.value.has(row.key) ? changeFromLast(row) : null
  const entry = entries.value.find((e) => e.itemId === row.id)
  if (pct === null || !entry) return base
  return `= ${formatCurrency(entry.value)} (${pct >= 0 ? '+' : ''}${pct.toFixed(1)}% from last)`
}

function isJump(row: UpdateRow): boolean {
  const pct = pastedKeys.value.has(row.key) ? changeFromLast(row) : null
  return pct !== null && Math.abs(pct) > 25
}

function onInput(row: UpdateRow, value: string): void {
  inputs.value[row.key] = value
  pasteNote.value = null
  pastedKeys.value.delete(row.key)
}

/** Text with several lines fills this row and the rows below it. */
function onPaste(event: ClipboardEvent, index: number): void {
  const parts = splitPastedValues(event.clipboardData?.getData('text') ?? '')
  if (!parts) return
  event.preventDefault()

  let filled = 0
  let lastIndex = index
  let dropped = 0
  parts.forEach((part, offset) => {
    const row = shownRows.value[index + offset]
    if (part === '') return
    if (!row) {
      dropped++
      return
    }
    inputs.value[row.key] = part
    pastedKeys.value.add(row.key)
    filled++
    lastIndex = index + offset
  })

  const from = shownRows.value[index]?.name ?? 'this row'
  pasteNote.value = `Pasted ${filled} ${filled === 1 ? 'value' : 'values'} from ${from}. Check each row: the amber ones moved more than 25%.${dropped > 0 ? ` ${dropped} did not fit: there are no more rows.` : ''}`
  void nextTick(() => focusRow(lastIndex))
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
      <div class="flex items-start justify-between gap-3">
        <div>
          <h2 class="text-sm font-semibold text-(--ui-text)">Update balances</h2>
          <p class="text-xs text-(--ui-text-muted)">Add your bank files and type your values. One save keeps them all.</p>
        </div>
        <UButton label="Back" to="/net-worth" size="xs" color="neutral" variant="ghost" class="shrink-0" />
      </div>

      <div class="divide-y divide-(--ui-border) overflow-hidden rounded-sm border border-(--ui-border)">
        <UpdateSources />

        <UpdateBankFiles>
          <UpdateImportResult v-if="imported" :result="imported" />
          <UpdateFundList />
        </UpdateBankFiles>

        <section aria-labelledby="update-typed-title" class="px-3 pt-3 pb-2">
          <div class="flex flex-wrap items-end justify-between gap-3">
            <div class="min-w-0">
              <h3 id="update-typed-title" class="text-sm font-semibold text-(--ui-text)">Type these</h3>
              <p class="text-xs text-(--ui-text-muted)">Type a new value for each item that changed. Leave the others blank.</p>
              <p class="text-2xs mt-0.5 text-(--ui-text-muted)">
                Type 645k, or a change like <span class="font-[var(--font-mono)]">+0.5%</span> or <span class="font-[var(--font-mono)]">-200</span>. Enter goes
                to the next row. Paste a column to fill rows.
              </p>
            </div>
            <label class="text-2xs flex flex-col gap-1 tracking-wide text-(--ui-text-muted) uppercase">
              Value date
              <UInput v-model="date" type="date" :max="todayISO()" size="xs" variant="outline" color="neutral" aria-label="Value date" />
            </label>
          </div>
          <p
            v-if="pasteNote"
            role="status"
            data-testid="paste-note"
            class="mt-2 rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-2 text-xs text-(--ui-text)"
          >
            {{ pasteNote }}
          </p>
        </section>

        <div class="relative overflow-x-auto" data-testid="typed-values">
          <table class="min-w-full text-xs">
            <thead>
              <tr class="border-b border-(--ui-border) bg-(--ui-bg-elevated)">
                <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Item</th>
                <th
                  scope="col"
                  class="text-2xs hidden px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase sm:table-cell"
                >
                  Owner
                </th>
                <th
                  scope="col"
                  class="text-2xs hidden px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase sm:table-cell"
                >
                  Last value
                </th>
                <th
                  scope="col"
                  class="text-2xs hidden px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase sm:table-cell"
                >
                  Age
                </th>
                <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">New value</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, i) in shownRows" :key="row.key" class="border-b border-(--ui-border)/60" :class="i % 2 === 1 ? 'bg-(--ui-bg-elevated)/30' : ''">
                <td class="px-3 py-2">
                  <p class="font-medium text-(--ui-text)">{{ row.name }}</p>
                  <p class="text-2xs text-(--ui-text-muted)">{{ row.kindLabel }}</p>
                  <!-- A phone has room for 2 columns: the field must be on the screen. -->
                  <p class="text-2xs text-(--ui-text-muted) sm:hidden">
                    <template v-if="row.lastValue !== null">
                      <span class="font-[var(--font-mono)] text-(--ui-text)">{{ formatCurrency(row.lastValue) }}</span
                      >,
                    </template>
                    {{ ageLabel(row.ageDays) }}
                    <span v-if="isDue(row)" class="font-semibold text-[var(--color-signal-red)]">Due</span>
                  </p>
                </td>
                <td class="hidden px-3 py-2 text-(--ui-text-muted) sm:table-cell">{{ row.ownerName }}</td>
                <td class="hidden px-3 py-2 text-right font-[var(--font-mono)] text-(--ui-text) sm:table-cell">
                  {{ row.lastValue === null ? '' : formatCurrency(row.lastValue) }}
                </td>
                <td class="hidden px-3 py-2 text-(--ui-text-muted) sm:table-cell">
                  {{ ageLabel(row.ageDays) }}<template v-if="row.lastDate"> ({{ ui.formatDate(row.lastDate) }})</template>
                  <span v-if="isDue(row)" data-testid="due-badge" class="ml-1 font-semibold text-[var(--color-signal-red)]">Due</span>
                </td>
                <td class="px-3 py-2 text-right">
                  <UpdateValueInput
                    :ref="(el: unknown) => setField(i, el)"
                    :model-value="inputs[row.key] ?? ''"
                    :label="`New value for ${row.name}`"
                    :error="errorFor(row.key)"
                    :hint="rowHint(row)"
                    :warn="isJump(row)"
                    @update:model-value="onInput(row, $event)"
                    @keydown="onKeydown($event, i)"
                    @paste="onPaste($event, i)"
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

      <UpdateSaveBar
        :net-worth-now="netWorthNow"
        :change="change"
        :typed-count="typedCount"
        :file-count="readyFiles.length"
        :ticker-count="imports.plan?.changes.length ?? 0"
        :blockers="blockers"
        :left-out="leftOut"
        :reading="imports.reading"
        :saving="saving"
        :outcome="outcome"
        :can-save="canSaveUpdate"
        @save="saveUpdate"
      />
    </template>
  </div>
</template>
