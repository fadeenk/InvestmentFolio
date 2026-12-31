<script setup lang="ts">
defineProps<{
  name: string
  note: string
}>()
</script>

<template>
  <UPopover v-if="note.trim() !== ''" :content="{ align: 'start' }">
    <UButton
      icon="i-lucide-sticky-note"
      size="xs"
      color="neutral"
      variant="ghost"
      class="-my-1 -mr-5.5 ml-0.5 p-0.5 align-middle"
      :aria-label="`Note: ${name}`"
    />
    <template #content>
      <div
        role="region"
        tabindex="0"
        :aria-label="`Note: ${name}`"
        data-testid="item-note"
        :class="[
          'max-h-[min(24rem,var(--reka-popover-content-available-height))] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto',
          'p-3 text-xs wrap-anywhere whitespace-pre-wrap text-(--ui-text)',
        ]"
        v-text="note"
      />
    </template>
  </UPopover>
</template>
