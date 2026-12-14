<script setup lang="ts">
import { computed, ref } from 'vue'
import { useUiStore } from '~/stores/ui'
import { ASSET_KIND_GROUP_LABELS, ASSET_KIND_LABELS, KIND_ORDER } from '~/utils/assetKinds'
import type { AssetLine } from '~/utils/netWorth'

const props = defineProps<{
  title: string
  lines: AssetLine[]
  emptyText?: string
  /** Counted change of each item over a range, by `asset:<id>`. Leave out to hide the Change column. */
  changes?: Record<string, number> | null
  /** Show one section per kind, each with its subtotal, that the user can close. */
  grouped?: boolean
}>()

const emit = defineEmits<{ edit: [id: string] }>()

const ui = useUiStore()

interface Group {
  key: string
  title: string | null
  lines: AssetLine[]
  counted: number
}

const groups = computed<Group[]>(() => {
  if (!props.grouped) return [{ key: 'all', title: null, lines: props.lines, counted: 0 }]
  return KIND_ORDER.map((kind) => {
    const lines = props.lines.filter((l) => l.asset.kind === kind)
    return { key: kind, title: ASSET_KIND_GROUP_LABELS[kind], lines, counted: lines.reduce((s, l) => s + l.counted, 0) }
  }).filter((g) => g.lines.length > 0)
})

const closedGroups = ref(new Set<string>())

function toggleGroup(key: string): void {
  const next = new Set(closedGroups.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  closedGroups.value = next
}

/** Columns after Counted: Change (when shown), Equity, As of, Actions. */
const columnsAfterCounted = computed(() => (props.changes ? 4 : 3))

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
          <tbody v-for="group in groups" :key="group.key" :data-testid="group.title ? 'kind-group' : undefined">
            <tr v-if="group.title" class="border-b border-(--ui-border) bg-(--ui-bg-elevated)/60">
              <th scope="rowgroup" colspan="4" class="px-3 py-1.5 text-left">
                <button
                  type="button"
                  class="flex items-center gap-1.5 font-semibold text-(--ui-text)"
                  :aria-expanded="!closedGroups.has(group.key)"
                  data-testid="kind-group-toggle"
                  @click="toggleGroup(group.key)"
                >
                  <UIcon :name="closedGroups.has(group.key) ? 'i-lucide-chevron-right' : 'i-lucide-chevron-down'" class="h-3.5 w-3.5" aria-hidden="true" />
                  {{ group.title }}
                  <span class="font-normal text-(--ui-text-muted)">({{ group.lines.length }})</span>
                </button>
              </th>
              <td data-testid="kind-group-total" class="px-3 py-1.5 text-right font-[var(--font-mono)] font-semibold text-(--ui-text)">
                {{ formatCurrency(group.counted) }}
              </td>
              <td :colspan="columnsAfterCounted" />
            </tr>
            <template v-if="!closedGroups.has(group.key)">
              <tr
                v-for="(line, i) in group.lines"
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
            </template>
          </tbody>
          <tbody v-if="lines.length === 0">
            <tr>
              <td :colspan="changes ? 9 : 8" class="px-3 py-6 text-center text-(--ui-text-muted)">{{ emptyText ?? 'Nothing here yet.' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </section>
</template>
