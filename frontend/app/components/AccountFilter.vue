<script setup lang="ts">
defineProps<{
  items: { label: string; value: string }[]
  /** How many accounts are closed. The switch shows only when there is one. */
  closedCount: number
}>()

const selected = defineModel<string>('selected', { required: true })
const showClosed = defineModel<boolean>('showClosed', { required: true })
</script>

<template>
  <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
    <span class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">Account</span>
    <!-- One menu instead of a button per account, so the filter keeps its width with any number of accounts. -->
    <USelectMenu
      v-model="selected"
      :items="items"
      value-key="value"
      size="xs"
      color="neutral"
      variant="outline"
      aria-label="Account"
      :search-input="{ placeholder: 'Find an account' }"
      class="w-64 max-w-full min-w-0"
    />
    <USwitch v-if="closedCount > 0" v-model="showClosed" size="xs" :label="`Show closed accounts (${closedCount})`" aria-label="Show closed accounts" />
  </div>
</template>
