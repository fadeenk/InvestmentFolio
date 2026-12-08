<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useNetWorthStore } from '~/stores/netWorth.store'
import { useVaultStore } from '~/stores/vault.store'
import { AssetKind, Metal, ValuationMode, WeightUnit } from '~/types/enums'
import type { MetalHolding } from '~/types/vault'
import { ASSET_KIND_LABELS, OTHER_KINDS, defaultInvestable, isAccountAsset, isAccountKind, isBelowTotalKind } from '~/utils/assetKinds'
import { METAL_LABELS, WEIGHT_UNIT_LABELS, metalOf } from '~/utils/metals'
import { todayISO } from '~/utils/netWorth'

const props = defineProps<{
  mode: 'asset' | 'debt'
  /** Id of the Asset or Debt to edit; null adds a new one. */
  itemId: string | null
}>()

const open = defineModel<boolean>('open', { default: false })

const store = useNetWorthStore()
const vault = useVaultStore()

type OtherKind = (typeof OTHER_KINDS)[number]

const form = reactive({
  kind: AssetKind.Property as AssetKind,
  displayName: '',
  ownerId: '',
  sharePct: 100,
  investable: true,
  valuationMode: ValuationMode.Typed as ValuationMode,
  linkedAssetId: null as string | null,
  /** Debts: typed text. Blank means no rate. */
  interestRate: '',
  notes: '',
  /** Typed text. Blank means no first value. */
  initialValue: '',
  initialDate: todayISO(),
  closed: false,
  closedOn: todayISO(),
  /** Precious metals: typed text. A blank weight means the value is typed, not calculated. */
  metal: Metal.Gold as Metal,
  metalWeight: '',
  metalUnit: WeightUnit.TroyOunce as WeightUnit,
  metalPurity: '100',
  /** Private investments: typed text. Blank means 0. */
  discountPct: '',
})
const error = ref<string | null>(null)

const isEdit = computed(() => props.itemId !== null)
const editedAsset = computed(() => (props.mode === 'asset' && props.itemId ? (vault.payload?.assets.find((a) => a.id === props.itemId) ?? null) : null))
const editedDebt = computed(() => (props.mode === 'debt' && props.itemId ? (vault.payload?.debts.find((d) => d.id === props.itemId) ?? null) : null))

const title = computed(() => `${isEdit.value ? 'Edit' : 'Add'} ${props.mode}`)
const isAccount = computed(() => props.mode === 'asset' && isAccountKind(form.kind))
const showInvestable = computed(() => props.mode === 'asset' && !isBelowTotalKind(form.kind))

const kindItems = OTHER_KINDS.map((k) => ({ label: ASSET_KIND_LABELS[k], value: k as AssetKind }))
const ownerItems = computed(() => store.owners.map((o) => ({ label: o.name, value: o.id })))
const modeItems = [
  { label: 'Calculated from positions and prices', value: ValuationMode.Calculated },
  { label: 'Typed by me', value: ValuationMode.Typed },
]
const metalItems = Object.values(Metal).map((m) => ({ label: METAL_LABELS[m], value: m as Metal }))
const unitItems = Object.values(WeightUnit).map((u) => ({ label: WEIGHT_UNIT_LABELS[u], value: u as WeightUnit }))
const linkItems = computed(() => [
  { label: 'None', value: null as string | null },
  ...(vault.payload?.assets ?? [])
    .filter((a) => a.closedOn === null || a.id === form.linkedAssetId)
    .map((a) => ({ label: a.displayName, value: a.id as string | null })),
])

function reset(): void {
  error.value = null
  const defaultOwner = store.owners[0]?.id ?? ''
  const asset = editedAsset.value
  const debt = editedDebt.value
  form.kind = asset?.kind ?? AssetKind.Property
  form.displayName = asset?.displayName ?? debt?.displayName ?? ''
  form.ownerId = asset?.ownerId ?? debt?.ownerId ?? defaultOwner
  form.sharePct = asset?.sharePct ?? debt?.sharePct ?? 100
  form.investable = asset?.investable ?? defaultInvestable(AssetKind.Property)
  form.valuationMode = asset?.valuationMode ?? ValuationMode.Typed
  form.linkedAssetId = debt?.linkedAssetId ?? null
  form.interestRate = debt?.interestRatePct === null || debt?.interestRatePct === undefined ? '' : String(debt.interestRatePct)
  form.notes = asset?.notes ?? debt?.notes ?? ''
  form.initialValue = ''
  form.initialDate = todayISO()
  const closedOn = asset?.closedOn ?? debt?.closedOn ?? null
  form.closed = closedOn !== null
  form.closedOn = closedOn ?? todayISO()
  const holding = asset ? metalOf(asset) : undefined
  form.metal = holding?.metal ?? Metal.Gold
  form.metalWeight = holding ? String(holding.weight) : ''
  form.metalUnit = holding?.unit ?? WeightUnit.TroyOunce
  form.metalPurity = holding ? String(holding.purityPct) : '100'
  form.discountPct = asset && !isAccountAsset(asset) && asset.discountPct ? String(asset.discountPct) : ''
}

watch(
  () => open.value,
  (isOpen) => {
    if (isOpen) reset()
  },
  { immediate: true },
)

watch(
  () => form.kind,
  (kind) => {
    if (!isEdit.value) form.investable = defaultInvestable(kind)
  },
)

function numberFrom(value: unknown): number {
  return value === '' || value === null || value === undefined ? Number.NaN : Number(value)
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** The first value the user typed, or undefined when the field is blank. */
function firstValue(): number | undefined {
  if (form.initialValue.trim() === '') return undefined
  const text = form.initialValue.replace(/[$,\s]/g, '')
  return text === '' ? Number.NaN : Number(text)
}

function textNumber(text: string): number {
  const stripped = text.replace(/[,\s]/g, '')
  return stripped === '' ? Number.NaN : Number(stripped)
}

/** The weight and purity typed in the form; null when the weight is blank (the value stays typed). */
function typedHolding(): MetalHolding | null {
  if (form.metalWeight.trim() === '') return null
  return { metal: form.metal, weight: textNumber(form.metalWeight), unit: form.metalUnit, purityPct: textNumber(form.metalPurity) }
}

/** The interest rate typed in the form; blank is no rate. */
function typedInterestRate(): number | null {
  const text = form.interestRate.replace(/%/g, '')
  return text.trim() === '' ? null : textNumber(text)
}

/** The discount typed in the form; blank is 0. */
function typedDiscount(): number {
  return form.discountPct.trim() === '' ? 0 : textNumber(form.discountPct)
}

function submit(): void {
  error.value = null
  try {
    // Check before the first change is made, so a bad date cannot leave a half-saved edit.
    if (isEdit.value && form.closed && !ISO_DATE.test(form.closedOn)) throw new Error('Closed date must look like YYYY-MM-DD.')
    if (props.mode === 'asset') {
      if (editedAsset.value) {
        const id = editedAsset.value.id
        store.updateAsset(id, {
          displayName: form.displayName,
          ownerId: form.ownerId,
          sharePct: form.sharePct,
          investable: form.investable,
          valuationMode: form.valuationMode,
          notes: form.notes,
          ...(form.kind === AssetKind.PreciousMetals ? { metal: typedHolding() } : {}),
          ...(form.kind === AssetKind.PrivateInvestment ? { discountPct: typedDiscount() } : {}),
        })
        store.setAssetClosed(id, form.closed ? form.closedOn : null)
      } else {
        store.addAsset({
          kind: form.kind as OtherKind,
          displayName: form.displayName,
          ownerId: form.ownerId,
          sharePct: form.sharePct,
          investable: form.investable,
          notes: form.notes,
          initialValue: firstValue(),
          initialDate: form.initialDate,
          metal: form.kind === AssetKind.PreciousMetals ? (typedHolding() ?? undefined) : undefined,
          discountPct: form.kind === AssetKind.PrivateInvestment ? typedDiscount() : undefined,
        })
      }
    } else if (editedDebt.value) {
      const id = editedDebt.value.id
      store.updateDebt(id, {
        displayName: form.displayName,
        ownerId: form.ownerId,
        sharePct: form.sharePct,
        linkedAssetId: form.linkedAssetId,
        interestRatePct: typedInterestRate(),
        notes: form.notes,
      })
      store.setDebtClosed(id, form.closed ? form.closedOn : null)
    } else {
      store.addDebt({
        displayName: form.displayName,
        ownerId: form.ownerId,
        sharePct: form.sharePct,
        linkedAssetId: form.linkedAssetId,
        interestRatePct: typedInterestRate(),
        notes: form.notes,
        initialValue: firstValue(),
        initialDate: form.initialDate,
      })
    }
    open.value = false
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Could not save.'
  }
}

function remove(): void {
  const label = props.mode === 'asset' ? 'asset' : 'debt'
  if (!window.confirm(`Delete this ${label} and all its values? This cannot be undone.`)) return
  error.value = null
  try {
    if (editedAsset.value) store.removeAsset(editedAsset.value.id)
    else if (editedDebt.value) store.removeDebt(editedDebt.value.id)
    open.value = false
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Could not delete.'
  }
}
</script>

<template>
  <USlideover v-model:open="open" :title="title" :description="mode === 'asset' ? 'Anything you own that has a value.' : 'Anything you owe.'">
    <template #body>
      <form class="space-y-4" @submit.prevent="submit">
        <UFormField v-if="mode === 'asset' && !isEdit" label="Kind">
          <USelect v-model="form.kind" :items="kindItems" aria-label="Asset kind" class="w-full" />
        </UFormField>
        <p v-else-if="mode === 'asset'" class="text-xs text-(--ui-text-muted)">
          {{ ASSET_KIND_LABELS[form.kind] }}<template v-if="isAccount"> &middot; bank, type and account number are edited in Settings.</template>
        </p>

        <UFormField label="Name">
          <UInput v-model="form.displayName" aria-label="Name" class="w-full" />
        </UFormField>

        <div class="grid gap-4 sm:grid-cols-2">
          <UFormField label="Owner">
            <USelect v-model="form.ownerId" :items="ownerItems" aria-label="Owner" class="w-full" />
          </UFormField>
          <UFormField label="Share %" :help="mode === 'asset' ? 'Your part of this asset.' : 'Your part of this debt.'">
            <UInput
              :model-value="form.sharePct"
              type="number"
              min="0"
              max="100"
              step="0.01"
              aria-label="Share percent"
              class="w-full"
              @update:model-value="form.sharePct = numberFrom($event)"
            />
          </UFormField>
        </div>

        <UCheckbox v-if="showInvestable" v-model="form.investable" label="Counts in Investable assets" />

        <UFormField v-if="isEdit && isAccount" label="Value source">
          <USelect v-model="form.valuationMode" :items="modeItems" aria-label="Value source" class="w-full" />
        </UFormField>

        <UFormField v-if="mode === 'debt'" label="Paid for" help="Link a loan to its asset to see equity.">
          <USelect v-model="form.linkedAssetId" :items="linkItems" aria-label="Linked asset" class="w-full" />
        </UFormField>

        <UFormField v-if="mode === 'debt'" label="Interest rate %" help="The yearly rate, for example 2.625. Leave blank if you do not know it.">
          <UInput v-model="form.interestRate" inputmode="decimal" placeholder="Optional" aria-label="Interest rate percent" class="w-full" />
        </UFormField>

        <fieldset v-if="mode === 'asset' && form.kind === AssetKind.PreciousMetals" class="space-y-3 rounded-sm border border-(--ui-border) p-3">
          <legend class="text-2xs px-1 tracking-wide text-(--ui-text-muted) uppercase">Price by weight</legend>
          <p class="text-xs text-(--ui-text-muted)">
            Enter a weight and the app prices this item every day from Yahoo. Leave the weight blank to type the value yourself.
          </p>
          <div class="grid gap-4 sm:grid-cols-2">
            <UFormField label="Metal">
              <USelect v-model="form.metal" :items="metalItems" aria-label="Metal" class="w-full" />
            </UFormField>
            <UFormField label="Unit">
              <USelect v-model="form.metalUnit" :items="unitItems" aria-label="Weight unit" class="w-full" />
            </UFormField>
            <UFormField label="Weight">
              <UInput v-model="form.metalWeight" inputmode="decimal" placeholder="Optional" aria-label="Metal weight" class="w-full" />
            </UFormField>
            <UFormField label="Purity %" help="24 karat is 100. 14 karat is 58.5. A 999 bar is 99.9.">
              <UInput v-model="form.metalPurity" inputmode="decimal" aria-label="Metal purity percent" class="w-full" />
            </UFormField>
          </div>
        </fieldset>

        <UFormField
          v-if="mode === 'asset' && form.kind === AssetKind.PrivateInvestment"
          label="After-tax discount %"
          help="Taken off this item in the after-tax view. Leave blank when the value already includes a discount."
        >
          <UInput v-model="form.discountPct" inputmode="decimal" placeholder="0" aria-label="After-tax discount percent" class="w-full" />
        </UFormField>

        <div v-if="!isEdit" class="grid gap-4 sm:grid-cols-2">
          <UFormField :label="mode === 'asset' ? 'Value now' : 'Balance now'">
            <UInput v-model="form.initialValue" inputmode="decimal" placeholder="Optional" aria-label="First value" class="w-full" />
          </UFormField>
          <UFormField label="As of">
            <UInput v-model="form.initialDate" type="date" :max="todayISO()" aria-label="First value date" class="w-full" />
          </UFormField>
        </div>

        <UFormField label="Notes">
          <UInput v-model="form.notes" aria-label="Notes" class="w-full" />
        </UFormField>

        <div v-if="isEdit" class="space-y-2">
          <UCheckbox v-model="form.closed" label="Closed (value is 0 from this date)" />
          <UInput v-if="form.closed" v-model="form.closedOn" type="date" aria-label="Closed on" class="w-full" />
        </div>

        <p
          v-if="error"
          role="alert"
          class="rounded-sm border border-[var(--color-signal-red)]/30 bg-[var(--color-signal-red)]/10 px-3 py-2 text-xs text-[var(--color-signal-red)]"
        >
          {{ error }}
        </p>

        <div class="flex flex-wrap gap-2">
          <UButton type="submit" :label="isEdit ? 'Save changes' : `Add ${mode}`" color="primary" />
          <UButton label="Cancel" color="neutral" variant="outline" @click="open = false" />
          <UButton v-if="isEdit && !isAccount" label="Delete" color="error" variant="ghost" class="ml-auto" @click="remove" />
        </div>
      </form>
    </template>
  </USlideover>
</template>
