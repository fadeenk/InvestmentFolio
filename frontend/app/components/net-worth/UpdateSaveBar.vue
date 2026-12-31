<script setup lang="ts">
import { computed } from 'vue'
import type { SaveOutcome } from '~/composables/useUpdateSave'
import { plural } from '~/utils/importText'
import { formatSignedCurrency } from '~/utils/updateImpact'

const props = defineProps<{
  netWorthNow: number
  change: number
  typedCount: number
  clearedCount: number
  fileCount: number
  tickerCount: number
  blockers: readonly string[]
  leftOut: readonly string[]
  reading: number
  saving: boolean
  outcome: SaveOutcome | null
  canSave: boolean
}>()

defineEmits<{ save: [] }>()

const after = computed(() => Math.round((props.netWorthNow + props.change) * 100) / 100)

function joinParts(parts: readonly string[]): string {
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
}

function clearedParts(accounts: number): string[] {
  return accounts > 0 ? [`${plural(accounts, 'account')} back to calculated cash`] : []
}

function workText(files: number, tickers: number, values: number, cleared: number): string {
  return joinParts([
    ...(files > 0 ? [plural(files, 'file')] : []),
    ...(tickers > 0 ? [plural(tickers, 'changed ticker')] : []),
    ...(values > 0 ? [plural(values, 'typed value')] : []),
    ...clearedParts(cleared),
  ])
}
const work = computed(() => workText(props.fileCount, props.tickerCount, props.typedCount, props.clearedCount))
const changeCount = computed(() => props.typedCount + props.clearedCount)
const changeName = computed(() => (props.typedCount === 0 ? 'the calculated cash' : `the typed ${changeCount.value === 1 ? 'value' : 'values'}`))
const hasImport = computed(() => props.fileCount + props.tickerCount > 0)

const saved = computed(() => {
  const { outcome } = props
  if (outcome?.kind !== 'saved') return null
  const { imported } = outcome
  const files = imported?.files.filter((file) => file.state === 'ready').length ?? 0
  return {
    ...outcome,
    hasImport: imported !== null,
    text: workText(files, imported?.changes.length ?? 0, outcome.count, outcome.cleared),
    valueText: joinParts([...(outcome.count > 0 || outcome.cleared === 0 ? [plural(outcome.count, 'value')] : []), ...clearedParts(outcome.cleared)]),
    time: new Date(outcome.savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }),
  }
})

function changeClass(value: number): string {
  if (value > 0) return 'text-[var(--color-accent-text)]'
  if (value < 0) return 'text-[var(--color-signal-red)]'
  return 'text-(--ui-text-muted)'
}

const buttonLabel = computed(() => (props.outcome?.kind === 'error' && props.outcome.kept ? 'Save file again' : 'Save update'))
</script>

<template>
  <div
    class="sticky bottom-2 z-10 space-y-2 rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-2"
    data-testid="update-save-bar"
    role="region"
    aria-label="Save update"
  >
    <p
      v-if="outcome?.kind === 'error'"
      role="alert"
      data-testid="save-error"
      class="rounded-sm border border-[var(--color-signal-red)]/30 bg-[var(--color-signal-red)]/10 px-3 py-2 text-xs break-words text-[var(--color-signal-red)]"
    >
      {{ outcome.message }}
    </p>

    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div class="min-w-0 flex-1 basis-60 text-xs break-words text-(--ui-text)" aria-live="polite" data-testid="save-bar-text">
        <template v-if="saving">
          <span class="flex items-center gap-1.5 text-(--ui-text-muted)">
            <UIcon name="i-lucide-loader-circle" class="h-3 w-3 motion-safe:animate-spin" />
            Saving {{ work ? `${work}, and the file` : 'the file' }}
          </span>
        </template>
        <template v-else-if="blockers.length > 0">
          <p class="font-semibold text-[var(--color-signal-red)]">Before you save:</p>
          <ul>
            <li v-for="blocker in blockers.slice(0, 4)" :key="blocker">{{ blocker }}</li>
            <li v-if="blockers.length > 4">and {{ blockers.length - 4 }} more</li>
          </ul>
        </template>
        <template v-else-if="reading > 0">
          <span class="text-(--ui-text-muted)">Reading {{ plural(reading, 'file') }}</span>
        </template>
        <template v-else-if="work">
          <p>
            <span class="font-semibold">{{ work }}</span
            >. Net worth now <span class="font-[var(--font-mono)] font-semibold">{{ formatCurrency(netWorthNow) }}</span>
            <template v-if="changeCount > 0"
              >, after {{ hasImport ? `${changeName} ` : '' }}<span class="font-[var(--font-mono)] font-semibold">{{ formatCurrency(after) }}</span>
              <span class="font-[var(--font-mono)] font-semibold" :class="changeClass(change)"> ({{ formatSignedCurrency(change) }})</span></template
            >.
          </p>
          <p v-if="hasImport" class="text-(--ui-text-muted)">
            {{ fileCount === 0 ? 'The ticker' : fileCount === 1 ? 'The file' : 'The files' }} {{ changeCount > 0 ? 'change it too' : 'can change it' }}. The new
            balances show after the save.
          </p>
        </template>
        <template v-else-if="saved">
          <span id="update-save-status" tabindex="-1" class="flex items-start gap-1.5 text-[var(--color-accent-text)] outline-none" data-testid="save-success">
            <UIcon name="i-lucide-check" class="mt-0.5 h-3 w-3 shrink-0" />
            <span v-if="saved.hasImport">
              Saved {{ saved.text || 'the file' }}.
              <template v-if="saved.downloaded">The file was downloaded.</template>
              <template v-else
                >File saved <span class="font-[var(--font-mono)]">{{ saved.time }}</span
                >.</template
              >
              Net worth now <span class="font-[var(--font-mono)] font-semibold">{{ formatCurrency(netWorthNow) }}</span
              >.
            </span>
            <span v-else>
              <template v-if="saved.downloaded">Values saved. The file was downloaded.</template>
              <template v-else>
                Saved {{ saved.valueText }}. File saved <span class="font-[var(--font-mono)]">{{ saved.time }}</span
                >.
              </template>
              Net worth <span class="font-[var(--font-mono)] font-semibold">{{ formatCurrency(saved.netWorth) }}</span>
              <span class="font-[var(--font-mono)] font-semibold"> ({{ formatSignedCurrency(saved.change) }})</span>.
            </span>
          </span>
        </template>
        <template v-else-if="outcome?.kind === 'error' && outcome.kept">
          <span class="text-(--ui-text-muted)">The update is in the file on screen. Save the file again to keep it.</span>
        </template>
        <template v-else>
          <span class="text-(--ui-text-muted)">Drop a bank file, or type a new value in any row.</span>
        </template>
        <p v-if="!saving && leftOut.length > 0" class="text-[var(--color-signal-red)]" data-testid="left-out">Not in the save: {{ leftOut.join(', ') }}.</p>
      </div>

      <UButton
        id="update-save-button"
        :label="buttonLabel"
        icon="i-lucide-save"
        size="xs"
        color="primary"
        :loading="saving"
        :disabled="!canSave"
        data-testid="save-update"
        @click="$emit('save')"
      />
    </div>
  </div>
</template>
