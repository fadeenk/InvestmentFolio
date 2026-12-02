<script setup lang="ts">
import { reactive, ref } from 'vue'
import { useFundDataStore } from '~/stores/fundData.store'
import { useVaultStore } from '~/stores/vault.store'
import type { CompanySize, Region } from '~/types/enums'
import type { FundOverride, OverrideClass } from '~/types/vault'
import { CLASS_LABELS, OVERRIDE_CLASSES, REGION_LABELS, REGION_ORDER, SIZE_LABELS, SIZE_ORDER } from '~/utils/fundTables'

const props = defineProps<{
  /** The holding's symbol (or name), in upper case. */
  symbol: string
}>()
const emit = defineEmits<{ done: [] }>()

const vault = useVaultStore()
const store = useFundDataStore()

const saved = vault.payload?.fundOverrides[props.symbol]

function percentText(fraction: number | undefined): string {
  return fraction === undefined ? '' : String(Math.round(fraction * 1000) / 10)
}

const form = reactive({
  kind: (saved?.mix ? 'mix' : (saved?.assetClass ?? '')) as '' | 'mix' | OverrideClass,
  stock: percentText(saved?.mix?.stock),
  bond: percentText(saved?.mix?.bond),
  cash: percentText(saved?.mix?.cash),
  region: (saved?.region ?? '') as '' | Region,
  size: (saved?.size ?? '') as '' | CompanySize,
  proxy: saved?.proxy ?? '',
  lookThrough: saved?.lookThrough === undefined ? 'auto' : saved.lookThrough ? 'yes' : 'no',
})
const error = ref<string | null>(null)

function percent(text: string): number {
  const n = text.trim() === '' ? 0 : Number(text)
  if (!Number.isFinite(n) || n < 0) throw new Error('Each part of a mix must be a number of 0 or more.')
  return n / 100
}

function save(): void {
  error.value = null
  try {
    const override: FundOverride = {}
    if (form.kind === 'mix') override.mix = { stock: percent(form.stock), bond: percent(form.bond), cash: percent(form.cash) }
    else if (form.kind !== '') override.assetClass = form.kind
    if (form.region !== '') override.region = form.region
    if (form.size !== '') override.size = form.size
    if (form.proxy.trim() !== '') override.proxy = form.proxy
    if (form.lookThrough !== 'auto') override.lookThrough = form.lookThrough === 'yes'
    store.setOverride(props.symbol, override)
    emit('done')
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Could not save'
  }
}

function clear(): void {
  store.clearOverride(props.symbol)
  emit('done')
}

const fieldClass = 'rounded-sm border border-(--ui-border) bg-(--ui-bg) px-2 py-1 text-xs text-(--ui-text)'
</script>

<template>
  <form class="space-y-3 px-3 py-3" data-testid="fund-editor" @submit.prevent="save">
    <p class="text-xs text-(--ui-text-muted)">
      Set what <span class="font-[var(--font-mono)] text-(--ui-text)">{{ symbol }}</span> is. What you leave out comes from Yahoo's data.
    </p>
    <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <label class="flex flex-col gap-1 text-xs text-(--ui-text-muted)">
        What it is
        <select v-model="form.kind" :class="fieldClass" data-testid="fund-kind">
          <option value="">Use Yahoo's data</option>
          <option v-for="cls in OVERRIDE_CLASSES" :key="cls" :value="cls">{{ CLASS_LABELS[cls] }} (all of it)</option>
          <option value="mix">A mix of stock, bonds and cash</option>
        </select>
      </label>
      <label class="flex flex-col gap-1 text-xs text-(--ui-text-muted)">
        Region of its stock
        <select v-model="form.region" :class="fieldClass" data-testid="fund-region">
          <option value="">Use the category table</option>
          <option v-for="r in REGION_ORDER" :key="r" :value="r">{{ REGION_LABELS[r] }}</option>
        </select>
      </label>
      <label class="flex flex-col gap-1 text-xs text-(--ui-text-muted)">
        Company size of its stock
        <select v-model="form.size" :class="fieldClass" data-testid="fund-size">
          <option value="">Use the category table</option>
          <option v-for="s in SIZE_ORDER" :key="s" :value="s">{{ SIZE_LABELS[s] }}</option>
        </select>
      </label>
      <label class="flex flex-col gap-1 text-xs text-(--ui-text-muted)">
        Look inside the funds it holds
        <select v-model="form.lookThrough" :class="fieldClass" data-testid="fund-look-through">
          <option value="auto">Automatic</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </select>
      </label>
    </div>

    <div v-if="form.kind === 'mix'" class="grid max-w-md grid-cols-3 gap-3">
      <label class="flex flex-col gap-1 text-xs text-(--ui-text-muted)">
        Stock %
        <input v-model="form.stock" inputmode="decimal" :class="fieldClass" data-testid="fund-mix-stock" />
      </label>
      <label class="flex flex-col gap-1 text-xs text-(--ui-text-muted)">
        Bonds %
        <input v-model="form.bond" inputmode="decimal" :class="fieldClass" data-testid="fund-mix-bond" />
      </label>
      <label class="flex flex-col gap-1 text-xs text-(--ui-text-muted)">
        Cash %
        <input v-model="form.cash" inputmode="decimal" :class="fieldClass" data-testid="fund-mix-cash" />
      </label>
    </div>

    <label class="flex max-w-xs flex-col gap-1 text-xs text-(--ui-text-muted)">
      Use the data of a similar public fund (ticker)
      <input v-model="form.proxy" placeholder="For example VTSAX" :class="fieldClass" data-testid="fund-proxy" />
    </label>

    <p v-if="error" role="alert" class="text-xs text-[var(--color-signal-red)]">{{ error }}</p>

    <div class="flex flex-wrap gap-2">
      <UButton type="submit" label="Save" size="xs" color="primary" />
      <UButton label="Clear my changes" size="xs" color="neutral" variant="outline" @click="clear" />
      <UButton label="Cancel" size="xs" color="neutral" variant="ghost" @click="emit('done')" />
    </div>
  </form>
</template>
