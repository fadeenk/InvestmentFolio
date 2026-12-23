<script setup lang="ts">
import { computed, onBeforeUnmount, useId } from 'vue'
import { useUiStore } from '~/stores/ui'
import type { PriceCheck, TickerEntry } from '~/stores/import.store'
import { parseTicker } from '~/utils/importPlan'
import type { SharePrice } from '~/utils/importPlan'
import { checkText } from '~/utils/importText'

/** Asks for the ticker of one fund name. */
const props = defineProps<{
  name: string
  entry: TickerEntry | undefined
  check: PriceCheck | undefined
  suggestion?: string
  sample: SharePrice | null
}>()

const emit = defineEmits<{
  /** Null: the fund has no ticker. */
  answer: [text: string | null]
  /** Time to compare the price of the ticker. */
  check: []
}>()

const ui = useUiStore()
const fieldId = useId()
const noteId = useId()

const text = computed(() => props.entry?.text ?? '')
const hasNone = computed(() => props.entry?.hasNone ?? false)
const error = computed(() => {
  const parsed = hasNone.value ? null : parseTicker(text.value)
  return parsed && 'error' in parsed ? parsed.error : null
})
const note = computed(() => (props.check && !hasNone.value && !error.value ? checkText(props.check, ui.formatDate) : null))
const offersSuggestion = computed(() => Boolean(props.suggestion) && !hasNone.value && text.value.trim().toUpperCase() !== props.suggestion)

/** The price is read when the user stops typing, not for each letter. */
let pause: ReturnType<typeof setTimeout> | undefined
function answer(value: string | null, wait = 0): void {
  clearTimeout(pause)
  emit('answer', value)
  pause = setTimeout(() => emit('check'), wait)
}
onBeforeUnmount(() => clearTimeout(pause))
</script>

<template>
  <div class="space-y-1.5 text-xs" data-testid="fund-ticker">
    <label :for="fieldId" class="block break-words text-(--ui-text)">
      What is the ticker of <span class="font-semibold">{{ name }}</span
      >?
      <span v-if="sample" class="text-(--ui-text-muted)">
        One share was <span class="font-[var(--font-mono)]">{{ formatCurrency(sample.price) }}</span> on {{ ui.formatDate(sample.date) }}.
      </span>
    </label>
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
      <UInput
        :id="fieldId"
        :model-value="text"
        :disabled="hasNone"
        placeholder="Ticker"
        autocapitalize="characters"
        autocomplete="off"
        spellcheck="false"
        size="xs"
        variant="outline"
        :color="error ? 'error' : 'neutral'"
        :highlight="Boolean(error)"
        class="w-32"
        :aria-invalid="error ? 'true' : undefined"
        :aria-describedby="error || note ? noteId : undefined"
        @update:model-value="answer(String($event ?? ''), 700)"
        @change="emit('check')"
      />
      <UButton v-if="offersSuggestion" :label="`Use ${suggestion}`" size="xs" color="neutral" variant="outline" @click="answer(suggestion!)" />
      <UCheckbox :model-value="hasNone" size="xs" label="It has no ticker" @update:model-value="answer($event === true ? null : text)" />
    </div>
    <p v-if="error" :id="noteId" class="text-[var(--color-signal-red)]">{{ error }}</p>
    <p
      v-else-if="note"
      :id="noteId"
      role="status"
      data-testid="ticker-check"
      :class="note.isWarning ? 'text-[var(--color-signal-amber)]' : 'text-(--ui-text-muted)'"
    >
      {{ note.text }}
    </p>
    <p v-else-if="hasNone" class="text-(--ui-text-muted)">The fund keeps its name as symbol, and a Sync reads no price for it.</p>
  </div>
</template>
