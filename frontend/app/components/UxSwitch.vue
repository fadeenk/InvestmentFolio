<script setup lang="ts">
import { useUxPreviewStore } from '~/stores/uxPreview'
import type { UxChoice } from '~/stores/uxPreview'

/** Preview only: `Now | 1 | 2 | 3`. Step 5 of ux-upgrade.md removes it. */
const ux = useUxPreviewStore()
const choices: { value: UxChoice; label: string }[] = [
  { value: 'now', label: 'Now' },
  { value: '1', label: '1' },
  { value: '2', label: '2' },
  { value: '3', label: '3' },
]
</script>

<template>
  <div class="flex items-center gap-2" data-testid="ux-switch">
    <span class="text-2xs font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Preview</span>
    <div role="group" aria-label="UX upgrade preview" class="flex gap-1">
      <UButton
        v-for="c in choices"
        :key="c.value"
        :label="c.label"
        size="xs"
        color="neutral"
        :variant="ux.choice === c.value ? 'solid' : 'outline'"
        :aria-pressed="ux.choice === c.value"
        :data-testid="`ux-${c.value}`"
        @click="ux.choice = c.value"
      />
    </div>
  </div>
</template>
