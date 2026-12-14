<script setup lang="ts">
import type { TotalExplained } from '~/utils/totalsExplained'

defineProps<{
  /** The name of the total, for the button label. */
  name: string
  definition: string
  explained: TotalExplained
  testId: string
}>()
</script>

<template>
  <UPopover>
    <UButton
      icon="i-lucide-info"
      size="xs"
      color="neutral"
      variant="ghost"
      class="-my-1 p-0.5"
      :aria-label="`What ${name} includes`"
      :data-testid="`${testId}-info`"
    />
    <template #content>
      <div class="max-w-80 space-y-2 p-3 text-xs normal-case" :data-testid="`${testId}-explained`">
        <p class="text-(--ui-text)">{{ definition }}</p>
        <div v-if="explained.includes.length > 0">
          <p class="font-medium text-(--ui-text)">Includes</p>
          <ul class="list-disc pl-4 text-(--ui-text-muted)">
            <li v-for="item in explained.includes" :key="item">{{ item }}</li>
          </ul>
        </div>
        <div v-if="explained.excludes.length > 0">
          <p class="font-medium text-(--ui-text)">Leaves out</p>
          <ul class="list-disc pl-4 text-(--ui-text-muted)">
            <li v-for="item in explained.excludes" :key="item">{{ item }}</li>
          </ul>
        </div>
      </div>
    </template>
  </UPopover>
</template>
