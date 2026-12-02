<script setup lang="ts">
import { formatCurrency, formatPercent } from '~/utils/format'
import type { HeldGroup } from '~/utils/allocation'

defineProps<{ groups: HeldGroup[] }>()
</script>

<template>
  <section class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated)" data-testid="held-card">
    <div class="border-b border-(--ui-border) px-3 py-2">
      <h2 class="text-xs font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Where it is held</h2>
    </div>
    <p v-if="groups.length === 0" class="px-3 py-4 text-xs text-(--ui-text-muted)">No data available</p>
    <table v-else class="min-w-full text-xs">
      <tbody v-for="group in groups" :key="group.institution">
        <tr class="border-t border-(--ui-border) bg-(--ui-bg)/40" data-testid="held-group">
          <th scope="row" class="px-3 py-1.5 text-left font-semibold text-(--ui-text)">{{ group.institution }}</th>
          <td class="px-3 py-1.5 text-right font-[var(--font-mono)] font-semibold text-(--ui-text)">{{ formatCurrency(group.value) }}</td>
          <td class="px-3 py-1.5 text-right font-[var(--font-mono)] text-(--ui-text-muted)">{{ formatPercent(group.pct) }}</td>
        </tr>
        <tr v-for="account in group.accounts" :key="account.key" class="border-t border-(--ui-border)/40" data-testid="held-account">
          <td class="py-1 pr-3 pl-6 text-(--ui-text-muted)">{{ account.label }}</td>
          <td class="px-3 py-1 text-right font-[var(--font-mono)] text-(--ui-text)">{{ formatCurrency(account.value) }}</td>
          <td class="px-3 py-1 text-right font-[var(--font-mono)] text-(--ui-text-muted)">{{ formatPercent(account.pct) }}</td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
