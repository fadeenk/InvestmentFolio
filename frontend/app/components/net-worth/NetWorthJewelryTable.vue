<script setup lang="ts">
import { useUiStore } from '~/stores/ui'
import type { JewelryRow, JewelrySection } from '~/utils/jewelry'
import { METAL_LABELS } from '~/utils/metals'

defineProps<{
  section: JewelrySection
  /** Gold per gram from the newest saved close, or null when none is saved. */
  goldPerGram: { k24: number; k21: number; asOf: string } | null
  /** Pure silver per gram from the newest saved close, or null when none is saved. */
  silverPerGram: { perGram: number; asOf: string } | null
}>()

const emit = defineEmits<{ edit: [id: string]; add: [] }>()

const ui = useUiStore()

const GRAMS = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

function purityLabel(row: JewelryRow): string {
  if (row.purityPct === null) return ''
  return row.karat === null ? `${row.purityPct}%` : `${row.karat}K (${row.purityPct}%)`
}

function money(value: number | null): string {
  return value === null ? '' : formatCurrency(value)
}

function date(value: string | null): string {
  return value === null ? '' : ui.formatDate(value)
}

const HEAD = 'text-2xs px-3 py-2 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase whitespace-nowrap'
const NUM = 'px-3 py-2.5 text-right font-[var(--font-mono)] whitespace-nowrap'
</script>

<template>
  <section data-testid="jewelry">
    <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-2xs font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Jewelry</h2>
      <div class="flex flex-wrap items-center gap-3 text-xs text-(--ui-text-muted)">
        <span v-if="goldPerGram" data-testid="gold-per-gram">
          Gold per gram: 24K {{ formatCurrency(goldPerGram.k24) }} &middot; 21K {{ formatCurrency(goldPerGram.k21) }} ({{ ui.formatDate(goldPerGram.asOf) }})
        </span>
        <span v-if="silverPerGram" data-testid="silver-per-gram">
          Silver per gram: {{ formatCurrency(silverPerGram.perGram) }} ({{ ui.formatDate(silverPerGram.asOf) }})
        </span>
        <UButton label="Add jewelry" icon="i-lucide-plus" size="xs" color="neutral" variant="outline" @click="emit('add')" />
      </div>
    </div>
    <div class="overflow-hidden rounded-sm border border-(--ui-border)">
      <div class="relative overflow-x-auto">
        <table class="min-w-full text-xs">
          <thead>
            <tr class="border-b border-(--ui-border) bg-(--ui-bg-elevated)">
              <th scope="col" :class="[HEAD, 'text-left']">Item</th>
              <th scope="col" :class="[HEAD, 'text-left']">Purity</th>
              <th scope="col" :class="[HEAD, 'text-right']">Weight (g)</th>
              <th scope="col" :class="[HEAD, 'text-left']">Bought</th>
              <th scope="col" :class="[HEAD, 'text-right']">Cost</th>
              <th scope="col" :class="[HEAD, 'text-right']">Cost / g</th>
              <th scope="col" :class="[HEAD, 'text-right']">Value</th>
              <th scope="col" :class="[HEAD, 'text-left']">Sold</th>
              <th scope="col" :class="[HEAD, 'text-right']">Sold price</th>
              <th scope="col" :class="[HEAD, 'text-right']">Net</th>
              <th scope="col" class="px-3 py-2"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(row, i) in section.rows"
              :key="row.line.asset.id"
              data-testid="jewelry-row"
              class="border-b border-(--ui-border)/60 transition-colors hover:bg-(--ui-bg-elevated)/50"
              :class="[i % 2 === 1 ? 'bg-(--ui-bg-elevated)/30' : '', row.isSold ? 'text-(--ui-text-muted)' : 'text-(--ui-text)']"
            >
              <td class="px-3 py-2.5">
                <p class="font-medium">{{ row.line.asset.displayName }}</p>
                <p class="text-2xs text-(--ui-text-muted)">
                  <template v-if="row.metal">{{ METAL_LABELS[row.metal] }}, priced by weight</template>
                  <template v-else>Typed value</template>
                </p>
              </td>
              <td class="px-3 py-2.5 whitespace-nowrap">{{ purityLabel(row) }}</td>
              <td :class="NUM">{{ row.grams === null ? '' : GRAMS.format(row.grams) }}</td>
              <td class="px-3 py-2.5 whitespace-nowrap">{{ date(row.purchasedOn) }}</td>
              <td :class="NUM">{{ money(row.cost) }}</td>
              <td :class="NUM">{{ money(row.costPerGram) }}</td>
              <td :class="NUM" data-testid="jewelry-value">{{ row.isSold ? '' : formatCurrency(row.line.value) }}</td>
              <td class="px-3 py-2.5 whitespace-nowrap">{{ date(row.soldOn) }}</td>
              <td :class="NUM">{{ money(row.soldPrice) }}</td>
              <td :class="[NUM, row.net === null ? '' : signClass(row.net)]" data-testid="jewelry-net">{{ money(row.net) }}</td>
              <td class="px-3 py-2.5 text-right">
                <UButton
                  label="Edit"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  :aria-label="`Edit ${row.line.asset.displayName}`"
                  @click="emit('edit', row.line.asset.id)"
                />
              </td>
            </tr>
            <tr v-if="section.rows.length === 0">
              <td colspan="11" class="px-3 py-6 text-center text-(--ui-text-muted)">No jewelry yet.</td>
            </tr>
          </tbody>
          <tfoot v-if="section.rows.length > 0">
            <tr class="bg-(--ui-bg-elevated) font-semibold text-(--ui-text)">
              <td class="px-3 py-2" colspan="4">Held (counted in net worth)</td>
              <td :class="NUM">{{ formatCurrency(section.heldCost) }}</td>
              <td />
              <td :class="NUM" data-testid="jewelry-held-total">{{ formatCurrency(section.heldCounted) }}</td>
              <td colspan="4" />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  </section>
</template>
