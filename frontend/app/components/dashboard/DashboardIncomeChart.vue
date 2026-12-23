<script setup lang="ts">
import type { YearBars } from '~/utils/yearBars'

defineProps<{ title: string; data: YearBars }>()
</script>

<template>
  <div class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated)">
    <div class="border-b border-(--ui-border) px-3 py-2">
      <span class="text-xs font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">{{ title }}</span>
    </div>
    <YearBarsChart :data="data" :label="title" />
  </div>
</template>
