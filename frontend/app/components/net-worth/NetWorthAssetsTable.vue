<script setup lang="ts">
import { useUiStore } from '~/stores/ui'
import { ASSET_KIND_LABELS } from '~/utils/assetKinds'
import type { AssetLine } from '~/utils/netWorth'

const props = defineProps<{
  title: string
  lines: AssetLine[]
  emptyText?: string
  /** Counted change of each item over a range, by `asset:<id>`. Leave out to hide the Change column. */
  changes?: Record<string, number> | null
}>()

const emit = defineEmits<{ edit: [id: string] }>()

const ui = useUiStore()

function changeOf(line: AssetLine): number {
  return props.changes?.[`asset:${line.asset.id}`] ?? 0
}

function asOfLabel(line: AssetLine): string {
  const closedOn = line.asset.closedOn
  if (line.isClosed && closedOn) return `Closed ${ui.formatDate(closedOn)}`
  return line.asOf ? ui.formatDate(line.asOf) : 'No value yet'
}
</script>

<template>
  <section>
    <h2 class="text-2xs mb-2 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">{{ title }}</h2>
    <div class="overflow-hidden rounded-sm border border-(--ui-border)">
      <div class="relative overflow-x-auto">
        <table class="min-w-full text-xs">
          <thead>
            <tr class="border-b border-(--ui-border) bg-(--ui-bg-elevated)">
              <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Name</th>
              <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Owner</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Share</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Value</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Counted</th>
              <th
                v-if="changes"
                scope="col"
                title="Change in the counted value over the range above"
                class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase"
              >
                Change
              </th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Equity</th>
              <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">As of</th>
              <th scope="col" class="px-3 py-2"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(line, i) in lines"
              :key="line.asset.id"
              class="border-b border-(--ui-border)/60 transition-colors hover:bg-(--ui-bg-elevated)/50"
              :class="i % 2 === 1 ? 'bg-(--ui-bg-elevated)/30' : ''"
            >
              <td class="px-3 py-2.5">
                <p class="font-medium text-(--ui-text)">{{ line.asset.displayName }}</p>
                <p class="text-2xs text-(--ui-text-muted)">
                  {{ ASSET_KIND_LABELS[line.asset.kind] }}<template v-if="line.asset.investable"> &middot; investable</template>
                </p>
              </td>
              <td class="px-3 py-2.5 text-(--ui-text-muted)">{{ line.ownerName }}</td>
              <td class="px-3 py-2.5 text-right font-[var(--font-mono)] text-(--ui-text)">{{ line.asset.sharePct }}%</td>
              <td class="px-3 py-2.5 text-right font-[var(--font-mono)] text-(--ui-text)">{{ formatCurrency(line.value) }}</td>
              <td class="px-3 py-2.5 text-right font-[var(--font-mono)] font-semibold text-(--ui-text)">{{ formatCurrency(line.counted) }}</td>
              <td v-if="changes" data-testid="item-change" class="px-3 py-2.5 text-right font-[var(--font-mono)]" :class="signClass(changeOf(line))">
                {{ changeOf(line) === 0 ? '—' : formatChangeCurrency(changeOf(line)) }}
              </td>
              <td class="px-3 py-2.5 text-right font-[var(--font-mono)] text-(--ui-text-muted)">
                {{ line.equity === null ? '' : formatCurrency(line.equity) }}
              </td>
              <td class="px-3 py-2.5 text-(--ui-text-muted)">{{ asOfLabel(line) }}</td>
              <td class="px-3 py-2.5 text-right">
                <UButton
                  label="Edit"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  :aria-label="`Edit ${line.asset.displayName}`"
                  @click="emit('edit', line.asset.id)"
                />
              </td>
            </tr>
            <tr v-if="lines.length === 0">
              <td :colspan="changes ? 9 : 8" class="px-3 py-6 text-center text-(--ui-text-muted)">{{ emptyText ?? 'Nothing here yet.' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </section>
</template>
