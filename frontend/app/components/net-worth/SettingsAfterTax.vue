<script setup lang="ts">
import { reactive, ref, watch } from 'vue'
import { useNetWorthStore } from '~/stores/netWorth.store'
import type { AfterTaxSettings, ReminderDays } from '~/types/vault'
import { ASSET_KIND_LABELS } from '~/utils/assetKinds'
import { REMINDER_KINDS } from '~/utils/reminders'

const store = useNetWorthStore()

/** Typed text, so a half-typed number does not change the file. */
const rates = reactive({ longTermRatePct: '', shortTermRatePct: '', incomeRatePct: '', propertySaleCostPct: '' })
const days = reactive<Record<string, string>>({})
const error = ref<string | null>(null)
const saved = ref(false)

function load(): void {
  const settings = store.afterTaxSettings
  if (settings) {
    rates.longTermRatePct = String(settings.longTermRatePct)
    rates.shortTermRatePct = String(settings.shortTermRatePct)
    rates.incomeRatePct = String(settings.incomeRatePct)
    rates.propertySaleCostPct = String(settings.propertySaleCostPct)
  }
  for (const kind of REMINDER_KINDS) days[kind] = String(store.reminderDays?.[kind] ?? '')
}

watch([() => store.afterTaxSettings, () => store.reminderDays], () => load(), { immediate: true })

function toNumber(text: string, label: string): number {
  const stripped = text.trim()
  const n = stripped === '' ? Number.NaN : Number(stripped)
  if (Number.isNaN(n)) throw new Error(`${label} must be a number.`)
  return n
}

function save(): void {
  error.value = null
  saved.value = false
  try {
    const rateUpdates: Partial<AfterTaxSettings> = {
      longTermRatePct: toNumber(rates.longTermRatePct, 'The long-term rate'),
      shortTermRatePct: toNumber(rates.shortTermRatePct, 'The short-term rate'),
      incomeRatePct: toNumber(rates.incomeRatePct, 'The income tax rate'),
      propertySaleCostPct: toNumber(rates.propertySaleCostPct, 'The property sale cost'),
    }
    const reminderUpdates: Partial<ReminderDays> = {}
    for (const kind of REMINDER_KINDS) reminderUpdates[kind] = toNumber(days[kind] ?? '', `The ${ASSET_KIND_LABELS[kind]} reminder`)
    store.saveTaxSettings(rateUpdates, reminderUpdates)
    saved.value = true
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Could not save.'
  }
}

/** The kinds in a stable order, with their labels. */
const reminderItems = REMINDER_KINDS.map((kind) => ({ kind, label: ASSET_KIND_LABELS[kind] }))
</script>

<template>
  <section data-testid="after-tax-settings">
    <h2 class="text-2xs mb-3 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">After-tax rates and reminders</h2>
    <div class="space-y-4 rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) p-3">
      <p class="text-xs text-(--ui-text-muted)">
        The after-tax view on the Net worth page uses these rates. Roth accounts and HSAs pay no tax. The file keeps market values only.
      </p>
      <div class="grid gap-3 md:grid-cols-4">
        <label class="text-2xs flex flex-col gap-1 tracking-wide text-(--ui-text-muted) uppercase">
          Long-term gains %
          <UInput v-model="rates.longTermRatePct" inputmode="decimal" aria-label="Long-term gains rate" size="xs" variant="outline" color="neutral" />
        </label>
        <label class="text-2xs flex flex-col gap-1 tracking-wide text-(--ui-text-muted) uppercase">
          Short-term gains %
          <UInput v-model="rates.shortTermRatePct" inputmode="decimal" aria-label="Short-term gains rate" size="xs" variant="outline" color="neutral" />
        </label>
        <label class="text-2xs flex flex-col gap-1 tracking-wide text-(--ui-text-muted) uppercase">
          Income tax % (traditional 401k, IRA)
          <UInput v-model="rates.incomeRatePct" inputmode="decimal" aria-label="Income tax rate" size="xs" variant="outline" color="neutral" />
        </label>
        <label class="text-2xs flex flex-col gap-1 tracking-wide text-(--ui-text-muted) uppercase">
          Property sale cost %
          <UInput v-model="rates.propertySaleCostPct" inputmode="decimal" aria-label="Property sale cost" size="xs" variant="outline" color="neutral" />
        </label>
      </div>

      <p class="text-xs text-(--ui-text-muted)">Remind me when a typed value is older than this many days. Use 0 for no reminder.</p>
      <div class="grid gap-3 md:grid-cols-4">
        <label v-for="item in reminderItems" :key="item.kind" class="text-2xs flex flex-col gap-1 tracking-wide text-(--ui-text-muted) uppercase">
          {{ item.label }}
          <UInput v-model="days[item.kind]" inputmode="numeric" :aria-label="`${item.label} reminder days`" size="xs" variant="outline" color="neutral" />
        </label>
      </div>

      <p v-if="error" role="alert" class="text-xs text-[var(--color-signal-red)]">{{ error }}</p>
      <p v-if="saved" role="status" class="text-xs text-[var(--color-accent-text)]">Saved</p>
      <UButton label="Save rates and reminders" size="xs" color="primary" @click="save" />
    </div>
  </section>
</template>
