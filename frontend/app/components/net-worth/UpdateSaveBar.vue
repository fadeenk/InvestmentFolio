<script setup lang="ts">
import { computed } from 'vue'
import type { SaveOutcome } from '~/composables/useUpdateSave'
import { formatSignedCurrency } from '~/utils/updateImpact'

const props = defineProps<{
  netWorthNow: number
  /** Net worth change of the typed values. */
  change: number
  typedCount: number
  invalidCount: number
  saving: boolean
  outcome: SaveOutcome | null
  canSave: boolean
}>()

defineEmits<{ save: [] }>()

const after = computed(() => Math.round((props.netWorthNow + props.change) * 100) / 100)

const savedTime = computed(() =>
  props.outcome?.kind === 'saved' ? new Date(props.outcome.savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : '',
)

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
      class="rounded-sm border border-[var(--color-signal-red)]/30 bg-[var(--color-signal-red)]/10 px-3 py-2 text-xs text-[var(--color-signal-red)]"
    >
      {{ outcome.message }}
    </p>

    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div class="min-w-0 text-xs text-(--ui-text)" aria-live="polite" data-testid="save-bar-text">
        <template v-if="saving">
          <span class="flex items-center gap-1.5 text-(--ui-text-muted)">
            <UIcon name="i-lucide-loader-circle" class="h-3 w-3 animate-spin" />
            Saving {{ typedCount }} {{ typedCount === 1 ? 'value' : 'values' }} and the file
          </span>
        </template>
        <template v-else-if="invalidCount > 0">
          <span class="font-semibold text-[var(--color-signal-red)]">Fix {{ invalidCount }} {{ invalidCount === 1 ? 'value' : 'values' }}</span>
          <span class="text-(--ui-text-muted)"> to save. Each one has a red note in its row.</span>
        </template>
        <template v-else-if="typedCount > 0">
          Net worth now <span class="font-[var(--font-mono)] font-semibold">{{ formatCurrency(netWorthNow) }}</span
          >, after
          <span class="font-[var(--font-mono)] font-semibold">{{ formatCurrency(after) }}</span>
          <span class="font-[var(--font-mono)] font-semibold" :class="changeClass(change)"> ({{ formatSignedCurrency(change) }})</span>
        </template>
        <template v-else-if="outcome?.kind === 'saved'">
          <span id="update-save-status" tabindex="-1" class="flex items-start gap-1.5 text-[var(--color-accent-text)] outline-none" data-testid="save-success">
            <UIcon name="i-lucide-check" class="mt-0.5 h-3 w-3 shrink-0" />
            <span>
              <template v-if="outcome.downloaded">Values saved. The file was downloaded.</template>
              <template v-else>
                Saved {{ outcome.count }} {{ outcome.count === 1 ? 'value' : 'values' }}. File saved <span class="font-[var(--font-mono)]">{{ savedTime }}</span
                >.
              </template>
              Net worth <span class="font-[var(--font-mono)] font-semibold">{{ formatCurrency(outcome.netWorth) }}</span>
              <span class="font-[var(--font-mono)] font-semibold"> ({{ formatSignedCurrency(outcome.change) }})</span>.
            </span>
          </span>
        </template>
        <template v-else-if="outcome?.kind === 'error' && outcome.kept">
          <span class="text-(--ui-text-muted)">The values are in the file on screen. Save the file again to keep them.</span>
        </template>
        <template v-else>
          <span class="text-(--ui-text-muted)">Type a new value in any row.</span>
        </template>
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
