<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import UpdateSaveBar from '~/components/net-worth/UpdateSaveBar.vue'
import UpdateValueInput from '~/components/net-worth/UpdateValueInput.vue'
import { useUpdateEntries } from '~/composables/useUpdateEntries'
import { useUpdateSave } from '~/composables/useUpdateSave'
import { useNetWorthStore } from '~/stores/netWorth.store'
import type { BalanceEntry } from '~/stores/netWorth.store'
import { useUiStore } from '~/stores/ui'
import { useUxPreviewStore } from '~/stores/uxPreview'
import { useVaultStore } from '~/stores/vault.store'
import { VaultStatus } from '~/types/vault'
import { todayISO } from '~/utils/netWorth'
import type { UpdateRow } from '~/utils/netWorth'
import { splitPastedValues } from '~/utils/valueInput'

const vault = useVaultStore()
const store = useNetWorthStore()
const ui = useUiStore()
const ux = useUxPreviewStore()

/** Upgrade 1: one "Save update" bar saves the values and the file. Upgrade 2: typed changes, Enter and paste. */
const oneMove = computed(() => ux.choice === '1')
const smart = computed(() => ux.choice === '2')
const perRowErrors = computed(() => oneMove.value || smart.value)

const isUnlocked = computed(() => vault.status === VaultStatus.UNLOCKED || vault.status === VaultStatus.SAVING)
const rows = computed(() => store.updateRows)
/** Assets whose newest value is older than the limit of their kind. */
const dueIds = computed(() => new Set(store.reminders.map((r) => r.assetId)))

function isDue(row: UpdateRow): boolean {
  return row.type === 'asset' && dueIds.value.has(row.id)
}

/** With upgrade 2, old values come first. The order is otherwise kept. */
const shownRows = computed(() => (smart.value ? [...rows.value.filter(isDue), ...rows.value.filter((r) => !isDue(r))] : rows.value))

const date = ref(todayISO())
/** Typed text per row key. A blank row means "no change". */
const inputs = ref<Record<string, string>>({})
const error = ref<string | null>(null)
const savedCount = ref<number | null>(null)

const { errorFor, hintFor, entries, invalidCount, typedCount, change, netWorthNow } = useUpdateEntries(rows, inputs, date, smart)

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

/** The values to save with the plain parse of today. Sets `error` and returns null for a text that is not a number. */
function plainEntries(): BalanceEntry[] | null {
  const list: BalanceEntry[] = []
  for (const row of rows.value) {
    const text = (inputs.value[row.key] ?? '').trim()
    if (text === '') continue
    const value = parseValue(text)
    if (!Number.isFinite(value)) {
      error.value = `"${text}" is not a valid value for ${row.name}.`
      return null
    }
    list.push({ itemId: row.id, value })
  }
  return list
}

function save(): void {
  error.value = null
  savedCount.value = null
  pasteNote.value = null

  const list = smart.value ? entries.value : plainEntries()
  if (list === null) return

  if (list.length === 0) {
    error.value = 'Type at least one new value.'
    return
  }

  try {
    savedCount.value = store.saveBalances(date.value, list)
    inputs.value = {}
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Could not save the values.'
  }
}

// ── Upgrade 1: save the values and the file in one move ─────────────────────────

const {
  saving,
  outcome,
  canSave: canSaveUpdate,
  saveUpdate,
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
    if (!perRowErrors.value) {
      save()
      return
    }
    if (event.shiftKey) focusRow(index - 1)
    else if (index + 1 < shownRows.value.length) focusRow(index + 1)
    else if (oneMove.value) document.getElementById('update-save-button')?.focus()
  } else if (smart.value && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    event.preventDefault()
    focusRow(index + (event.key === 'ArrowDown' ? 1 : -1))
  }
}

const pasteNote = ref<string | null>(null)

/** Upgrade 2: text with several lines fills this row and the rows below it. */
function onPaste(event: ClipboardEvent, index: number): void {
  if (!smart.value) return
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
    filled++
    lastIndex = index + offset
  })

  const from = shownRows.value[index]?.name ?? 'this row'
  pasteNote.value = `Pasted ${filled} ${filled === 1 ? 'value' : 'values'} from ${from}.${dropped > 0 ? ` ${dropped} did not fit: there are no more rows.` : ''}`
  error.value = null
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
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 class="text-sm font-semibold text-(--ui-text)">Update balances</h2>
          <p class="text-xs text-(--ui-text-muted)">Type a new value for each item that changed. Leave the others blank.</p>
          <p v-if="smart" class="text-2xs mt-0.5 text-(--ui-text-muted)">
            Type 645k, or a change like <span class="font-[var(--font-mono)]">+0.5%</span> or <span class="font-[var(--font-mono)]">-200</span>. Enter goes to
            the next row. Paste a column to fill rows.
          </p>
        </div>
        <div class="flex flex-wrap items-end gap-x-4 gap-y-2">
          <UxSwitch />
          <div class="flex flex-wrap items-end gap-2">
            <label class="text-2xs flex flex-col gap-1 tracking-wide text-(--ui-text-muted) uppercase">
              Value date
              <UInput v-model="date" type="date" :max="todayISO()" size="xs" variant="outline" color="neutral" aria-label="Value date" />
            </label>
            <UButton label="Back" to="/net-worth" size="xs" color="neutral" variant="ghost" />
          </div>
        </div>
      </div>

      <p
        v-if="pasteNote"
        role="status"
        data-testid="paste-note"
        class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-2 text-xs text-(--ui-text)"
      >
        {{ pasteNote }}
      </p>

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
              <tr v-for="(row, i) in shownRows" :key="row.key" class="border-b border-(--ui-border)/60" :class="i % 2 === 1 ? 'bg-(--ui-bg-elevated)/30' : ''">
                <td class="px-3 py-2">
                  <p class="font-medium text-(--ui-text)">{{ row.name }}</p>
                  <p class="text-2xs text-(--ui-text-muted)">{{ row.kindLabel }}</p>
                </td>
                <td class="px-3 py-2 text-(--ui-text-muted)">{{ row.ownerName }}</td>
                <td class="px-3 py-2 text-right font-[var(--font-mono)] text-(--ui-text)">{{ row.lastValue === null ? '' : formatCurrency(row.lastValue) }}</td>
                <td class="px-3 py-2 text-(--ui-text-muted)">
                  {{ ageLabel(row.ageDays) }}<template v-if="row.lastDate"> ({{ ui.formatDate(row.lastDate) }})</template>
                  <span v-if="isDue(row)" data-testid="due-badge" class="ml-1 font-semibold text-[var(--color-signal-red)]">Due</span>
                </td>
                <td class="px-3 py-2 text-right">
                  <template v-if="perRowErrors">
                    <UpdateValueInput
                      :ref="(el: unknown) => setField(i, el)"
                      :model-value="inputs[row.key] ?? ''"
                      :label="`New value for ${row.name}`"
                      :error="errorFor(row.key)"
                      :hint="smart ? hintFor(row.key) : null"
                      @update:model-value="inputs[row.key] = $event"
                      @keydown="onKeydown($event, i)"
                      @paste="onPaste($event, i)"
                    />
                  </template>
                  <UInput
                    v-else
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

      <template v-if="oneMove">
        <UpdateSaveBar
          :net-worth-now="netWorthNow"
          :change="change"
          :typed-count="typedCount"
          :invalid-count="invalidCount"
          :saving="saving"
          :outcome="outcome"
          :can-save="canSaveUpdate"
          @save="saveUpdate"
        />
      </template>
      <template v-else>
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

        <div class="flex flex-wrap items-center gap-2">
          <UButton
            label="Save values"
            size="xs"
            color="primary"
            :disabled="rows.length === 0 || changedCount === 0 || (smart && invalidCount > 0)"
            @click="save"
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
          <span v-if="smart && invalidCount > 0" class="text-xs text-[var(--color-signal-red)]"
            >Fix {{ invalidCount }} {{ invalidCount === 1 ? 'value' : 'values' }} to save.</span
          >
        </div>
      </template>
    </template>
  </div>
</template>
