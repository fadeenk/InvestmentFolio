<script setup lang="ts">
import { useUiStore } from '~/stores/ui'
import type { Reminder } from '~/utils/reminders'

defineProps<{ reminders: Reminder[] }>()

const ui = useUiStore()

function ageText(reminder: Reminder): string {
  if (reminder.ageDays === null || reminder.lastDate === null) return 'No value yet'
  return `${reminder.ageDays} days old (${ui.formatDate(reminder.lastDate)})`
}
</script>

<template>
  <section data-testid="reminders" class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-4 py-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-2xs font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Values to update</h2>
      <UButton label="Update balances" to="/net-worth/update" size="xs" color="primary" variant="outline" />
    </div>
    <ul class="mt-2 space-y-1 text-xs">
      <li v-for="reminder in reminders" :key="reminder.assetId" class="flex flex-wrap gap-x-2">
        <span class="font-medium text-(--ui-text)">{{ reminder.name }}</span>
        <span class="text-(--ui-text-muted)">{{ reminder.kindLabel }}</span>
        <span class="text-(--ui-text-muted)">&middot; {{ ageText(reminder) }}, due after {{ reminder.limitDays }} days</span>
      </li>
    </ul>
  </section>
</template>
