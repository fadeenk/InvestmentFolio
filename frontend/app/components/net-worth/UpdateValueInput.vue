<script setup lang="ts">
import { ref, useId } from 'vue'

/** One "New value" field on the Update balances page, with its own error and its result hint. */
defineProps<{
  modelValue: string
  label: string
  /** What is wrong with the typed text; marks the field invalid. */
  error?: string | null
  /** What a typed change comes to, like "= $645,000". */
  hint?: string | null
  /** The hint is amber: the value is far from the last one. */
  warn?: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
  keydown: [event: KeyboardEvent]
  paste: [event: ClipboardEvent]
}>()

const root = ref<HTMLElement | null>(null)
const messageId = useId()

/** Focus the field and select its text, as Tab does. */
function focus(): void {
  const input = root.value?.querySelector('input')
  input?.focus()
  input?.select()
}

defineExpose({ focus })
</script>

<template>
  <div ref="root" class="flex flex-col items-end gap-0.5">
    <UInput
      :model-value="modelValue"
      inputmode="text"
      enterkeyhint="next"
      placeholder="No change"
      size="xs"
      variant="outline"
      :color="error ? 'error' : 'neutral'"
      :highlight="Boolean(error)"
      class="w-36"
      :aria-label="label"
      :aria-invalid="error ? 'true' : undefined"
      :aria-describedby="error || hint ? messageId : undefined"
      data-value-input
      @update:model-value="emit('update:modelValue', String($event ?? ''))"
      @keydown="emit('keydown', $event)"
      @paste="emit('paste', $event)"
    />
    <p v-if="error" :id="messageId" class="text-2xs max-w-56 text-right text-[var(--color-signal-red)]">{{ error }}</p>
    <p
      v-else-if="hint"
      :id="messageId"
      class="text-2xs text-right font-[var(--font-mono)]"
      :class="warn ? 'text-[var(--color-signal-amber)]' : 'text-(--ui-text-muted)'"
    >
      {{ hint }}
    </p>
  </div>
</template>
