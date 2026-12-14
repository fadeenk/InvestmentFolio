<script setup lang="ts">
import { computed, ref } from 'vue'
import { Coverage } from '~/types/enums'
import { COVERAGE_LABELS, COVERAGE_NOTES } from '~/utils/insurance'
import type { InsuranceRow } from '~/utils/insurance'

const props = defineProps<{
  rows: InsuranceRow[]
}>()

/** The rule of each coverage in the table, once. */
const notes = computed(() =>
  Object.values(Coverage)
    .filter((c) => props.rows.some((r) => r.coverage === c))
    .map((c) => COVERAGE_NOTES[c]),
)

/** A null limit goes back to the built-in one. */
const emit = defineEmits<{ setLimit: [key: string, limit: number | null] }>()

const editingKey = ref<string | null>(null)
const draft = ref('')

function startEdit(row: InsuranceRow): void {
  editingKey.value = row.key
  draft.value = row.customLimit && row.limit !== null ? String(row.limit) : ''
}

function saveLimit(row: InsuranceRow): void {
  const n = Number(draft.value.replace(/[$,\s]/g, ''))
  emit('setLimit', row.key, draft.value.trim() === '' || !Number.isFinite(n) || n <= 0 ? null : n)
  editingKey.value = null
}
</script>

<template>
  <section id="insurance-limits" data-testid="insurance">
    <h2 class="text-2xs mb-2 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Insurance limits (FDIC and SIPC)</h2>
    <p class="mb-2 text-xs text-(--ui-text-muted)">
      One row per bank or broker. Each row uses the full account value, not value × Share. Set the institution of an account in Settings.
    </p>
    <div class="overflow-hidden rounded-sm border border-(--ui-border)">
      <div class="relative overflow-x-auto">
        <table class="min-w-full text-xs">
          <thead>
            <tr class="border-b border-(--ui-border) bg-(--ui-bg-elevated)">
              <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Institution</th>
              <th scope="col" class="text-2xs px-3 py-2 text-left font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Coverage</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Total</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Limit</th>
              <th scope="col" class="text-2xs px-3 py-2 text-right font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Over limit</th>
              <th scope="col" class="px-3 py-2"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.key" class="border-b border-(--ui-border)/60 align-top" data-testid="insurance-row">
              <td class="px-3 py-2.5">
                <p class="font-medium text-(--ui-text)">
                  {{ row.institution }}<span v-if="!row.institutionSet" class="font-normal text-(--ui-text-muted)"> (no institution set)</span>
                </p>
                <p v-if="row.institutionSet" class="text-2xs text-(--ui-text-muted)">
                  {{ row.accounts.map((a) => `${a.name} ${formatCurrency(a.value)}`).join(' · ') }}
                </p>
                <p v-if="row.note" class="text-2xs mt-0.5 max-w-md text-(--ui-text-muted)">{{ row.note }}</p>
              </td>
              <td class="px-3 py-2.5 text-(--ui-text)">{{ COVERAGE_LABELS[row.coverage] }}</td>
              <td class="px-3 py-2.5 text-right font-[var(--font-mono)] text-(--ui-text)">
                {{ formatCurrency(row.total) }}
                <p v-if="row.coverage === Coverage.Sipc && row.cashTotal > 0" class="text-2xs text-(--ui-text-muted)">
                  cash {{ formatCurrency(row.cashTotal) }}
                </p>
              </td>
              <td class="px-3 py-2.5 text-right font-[var(--font-mono)] text-(--ui-text)">
                <template v-if="editingKey === row.key">
                  <UInput
                    v-model="draft"
                    size="xs"
                    variant="outline"
                    color="neutral"
                    placeholder="Built-in limit"
                    :aria-label="`Your limit for ${row.institution}`"
                    class="w-32"
                    @keydown.enter="saveLimit(row)"
                  />
                </template>
                <template v-else>
                  {{ row.limit === null ? '—' : formatCurrency(row.limit) }}
                  <p v-if="row.cashLimit !== null" class="text-2xs text-(--ui-text-muted)">cash {{ formatCurrency(row.cashLimit) }}</p>
                  <p v-if="row.customLimit" class="text-2xs text-(--ui-text-muted)">your limit</p>
                </template>
              </td>
              <td
                data-testid="insurance-over"
                class="px-3 py-2.5 text-right font-[var(--font-mono)] font-semibold"
                :class="row.over > 0 ? 'text-[var(--color-signal-red)]' : 'text-(--ui-text-muted)'"
              >
                {{ row.over > 0 ? formatCurrency(row.over) : row.limit === null ? 'Not covered' : 'Covered' }}
              </td>
              <td class="px-3 py-2.5 text-right">
                <template v-if="row.institutionSet && row.coverage !== Coverage.None">
                  <UButton v-if="editingKey === row.key" label="Save" size="xs" color="primary" @click="saveLimit(row)" />
                  <UButton
                    v-else
                    label="Your limit"
                    size="xs"
                    color="neutral"
                    variant="ghost"
                    :aria-label="`Set your limit for ${row.institution}`"
                    @click="startEdit(row)"
                  />
                </template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
    <ul class="mt-2 space-y-0.5 text-xs text-(--ui-text-muted)" data-testid="insurance-notes">
      <li v-for="note in notes" :key="note">{{ note }}</li>
    </ul>
  </section>
</template>
