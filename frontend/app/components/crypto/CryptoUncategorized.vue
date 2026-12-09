<script setup lang="ts">
import { computed } from 'vue'
import { useCryptoStore } from '~/stores/crypto.store'
import type { RecordCategory, UncategorizedRecord } from '~/stores/crypto.store'
import { useUiStore } from '~/stores/ui'
import { CRYPTO_INCOME_TYPES, TransactionType } from '~/types/enums'

const crypto = useCryptoStore()
const ui = useUiStore()

const LIMIT = 50
const shown = computed(() => crypto.uncategorizedRecords.slice(0, LIMIT))
/** A checked record that left has one choice only, so the list shows only coins that arrived. */
const changeable = computed(() => crypto.checkedRecords.filter((record) => arrived(record)))
const shownChecked = computed(() => changeable.value.slice(0, LIMIT))

const TRANSFER_LABEL = 'Keep as transfer'

function arrived(record: UncategorizedRecord): boolean {
  return record.type !== TransactionType.TRANSFER_OUT
}

function choices(record: UncategorizedRecord): Array<{ label: string; category: RecordCategory }> {
  const keep = { label: TRANSFER_LABEL, category: 'transfer' as const }
  if (!arrived(record)) return [keep]
  return [keep, ...CRYPTO_INCOME_TYPES.map((type) => ({ label: type, category: type }))]
}

function direction(record: UncategorizedRecord): string {
  return arrived(record) ? 'arrived in' : 'left'
}
</script>

<template>
  <div v-if="crypto.uncategorizedRecords.length > 0 || changeable.length > 0" class="space-y-3">
    <section v-if="crypto.uncategorizedRecords.length > 0" data-testid="uncategorized">
      <h2 class="text-2xs mb-2 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Uncategorized records: check</h2>
      <p class="mb-2 text-xs text-(--ui-text-muted)">
        Coinbase did not say what these records are. Sync saved each one as a transfer: coins that arrived count as a purchase at their price, and coins that
        left go with no gain. If coins that arrived were a reward, choose its income type.
      </p>
      <div class="overflow-hidden rounded-sm border border-(--ui-border)">
        <ul class="divide-y divide-(--ui-border)/60 text-xs">
          <li
            v-for="record in shown"
            :key="record.id"
            class="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
            :data-testid="`uncategorized-${record.id}`"
          >
            <p class="text-(--ui-text)">
              <span class="text-(--ui-text-muted)">{{ ui.formatDate(record.date.slice(0, 10)) }}</span>
              <span class="ml-2 font-medium">{{ formatQuantity(record.quantity) }} {{ record.symbol }}</span>
              {{ direction(record) }} {{ record.accountName }}
            </p>
            <div class="flex flex-wrap gap-1">
              <UButton
                v-for="choice in choices(record)"
                :key="choice.category"
                :label="choice.label"
                size="xs"
                color="neutral"
                :variant="choice.category === 'transfer' ? 'outline' : 'ghost'"
                :aria-label="`${choice.label}: ${formatQuantity(record.quantity)} ${record.symbol} on ${record.date.slice(0, 10)}`"
                @click="crypto.categorizeRecord(record.id, choice.category)"
              />
            </div>
          </li>
        </ul>
      </div>
      <p v-if="crypto.uncategorizedRecords.length > LIMIT" class="mt-1 text-xs text-(--ui-text-muted)">
        Showing the newest {{ LIMIT }} of {{ crypto.uncategorizedRecords.length }}.
      </p>
    </section>

    <details v-if="changeable.length > 0" data-testid="checked-records" class="text-xs">
      <summary class="cursor-pointer text-(--ui-text-muted)">Checked Coinbase records ({{ changeable.length }})</summary>
      <p class="my-2 text-(--ui-text-muted)">You can change a record that you checked. A link to another wallet that was undone for income stays undone.</p>
      <div class="overflow-hidden rounded-sm border border-(--ui-border)">
        <ul class="divide-y divide-(--ui-border)/60">
          <li
            v-for="record in shownChecked"
            :key="record.id"
            class="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
            :data-testid="`checked-${record.id}`"
          >
            <p class="text-(--ui-text)">
              <span class="text-(--ui-text-muted)">{{ ui.formatDate(record.date.slice(0, 10)) }}</span>
              <span class="ml-2 font-medium">{{ formatQuantity(record.quantity) }} {{ record.symbol }}</span>
              {{ direction(record) }} {{ record.accountName }}.
              <span class="text-(--ui-text-muted)">Now: {{ record.category }}</span>
            </p>
            <div class="flex flex-wrap gap-1">
              <UButton
                v-for="choice in choices(record).filter((c) => c.category !== record.category)"
                :key="choice.category"
                :label="choice.label"
                size="xs"
                color="neutral"
                variant="ghost"
                :aria-label="`${choice.label}: ${formatQuantity(record.quantity)} ${record.symbol} on ${record.date.slice(0, 10)}`"
                @click="crypto.categorizeRecord(record.id, choice.category)"
              />
            </div>
          </li>
        </ul>
      </div>
      <p v-if="changeable.length > LIMIT" class="mt-1 text-(--ui-text-muted)">Showing the newest {{ LIMIT }} of {{ changeable.length }}.</p>
    </details>
  </div>
</template>
