<script setup lang="ts">
import { computed, nextTick, ref, toRaw } from 'vue'
import { useVaultStore } from '~/stores/vault.store'
import { VaultStatus } from '~/types/vault'
import { downloadFile } from '~/utils/download'
import { todayISO } from '~/utils/netWorth'
import { buildRecap, formatGrowth, recapYears } from '~/utils/recap'
import { layoutGrowth, layoutLine, layoutOwned, recapFileName, recapSentences, recapTitles } from '~/utils/recapCharts'
import type { RecapPart } from '~/utils/recapCharts'
import { svgToPng } from '~/utils/recapImage'

const IMAGE_SCALE = 2

const vault = useVaultStore()
const isUnlocked = computed(() => vault.status === VaultStatus.UNLOCKED || vault.status === VaultStatus.SAVING)

const file = computed(() => {
  void vault.revision
  return { payload: toRaw(vault.payload) }
})

const years = computed(() => (file.value.payload ? recapYears(file.value.payload, todayISO()).reverse() : []))
const chosenYear = ref<number | null>(null)
const year = computed({
  get: () => (chosenYear.value !== null && years.value.includes(chosenYear.value) ? chosenYear.value : years.value[0]!),
  set: (value: number) => (chosenYear.value = value),
})

const recap = computed(() => (file.value.payload ? buildRecap(file.value.payload, year.value, todayISO()) : null))
const titles = computed(() => recapTitles(recap.value!))
const sentences = computed(() => recapSentences(recap.value!))
const growthFor = computed(() => {
  const { years: all, year: chosen } = recap.value!
  return (width: number) => layoutGrowth(all, chosen, width)
})
const lineFor = computed(() => {
  const shown = recap.value!
  return (width: number) => layoutLine(shown, width)
})
const ownedFor = computed(() => {
  const { owned } = recap.value!
  return (width: number) => layoutOwned(owned, width)
})

const imagePart = ref<RecapPart | 'all' | null>(null)
const image = ref<{ svg: SVGSVGElement | null } | null>(null)
const hasFailed = ref(false)

async function save(part: RecapPart | 'all'): Promise<void> {
  if (imagePart.value !== null) return
  hasFailed.value = false
  imagePart.value = part
  try {
    await nextTick()
    downloadFile(recapFileName(year.value, part), await svgToPng(image.value!.svg!, IMAGE_SCALE), 'image/png')
  } catch {
    hasFailed.value = true
  } finally {
    imagePart.value = null
  }
}
</script>

<template>
  <div class="mx-auto w-full max-w-7xl space-y-4 px-4 py-4">
    <h1 class="sr-only">Recap</h1>

    <div v-if="!isUnlocked || !recap" class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-4 py-4">
      <p class="text-sm text-(--ui-text-muted)">Unlock your vault to see your recap.</p>
      <UButton label="Go to vault" color="primary" size="xs" to="/" class="mt-2" />
    </div>

    <div v-else class="mx-auto max-w-xl space-y-4">
      <div class="flex items-center justify-between gap-3">
        <USelect
          v-model="year"
          :items="years.map((value) => ({ label: String(value), value }))"
          aria-label="Year"
          size="xs"
          variant="outline"
          color="neutral"
          class="w-24"
        />
        <UButton label="Save image" icon="i-lucide-image-down" size="xs" color="primary" :disabled="imagePart !== null" @click="save('all')" />
      </div>
      <p v-if="hasFailed" role="alert" class="text-xs text-[var(--color-signal-red)]">The browser could not make the image. Try again.</p>

      <article class="space-y-6 rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) p-4 sm:p-6" data-testid="recap">
        <header>
          <h2 class="font-mono text-3xl font-bold text-(--ui-text)">{{ recap.year }}</h2>
          <p class="mt-1 text-lg font-semibold text-(--ui-text)" data-testid="recap-growth">
            Net worth growth <span class="font-mono font-bold">{{ formatGrowth(recap.growthPct) }}</span>
          </p>
        </header>

        <RecapChart
          :title="titles.growth"
          stop-name="a year"
          :sentences="sentences.growth"
          :layout-for="growthFor"
          :is-busy="imagePart !== null"
          @save="save('growth')"
        >
          <template #default="{ layout, active }"><RecapGrowth :layout="layout" :active="active" /></template>
        </RecapChart>
        <RecapChart
          :title="titles.year"
          stop-name="a week"
          :sentences="sentences.year"
          :layout-for="lineFor"
          :is-busy="imagePart !== null"
          @save="save('year')"
        >
          <template #default="{ layout, active }"><RecapLine :layout="layout" :active="active" /></template>
        </RecapChart>
        <RecapChart
          :title="titles.owned"
          stop-name="a group"
          :sentences="sentences.owned"
          :layout-for="ownedFor"
          :is-busy="imagePart !== null"
          @save="save('owned')"
        >
          <template #default="{ layout, active }"><RecapOwned :layout="layout" :active="active" /></template>
        </RecapChart>
      </article>

      <div v-if="imagePart" class="pointer-events-none fixed top-0 -left-[2000px]" aria-hidden="true">
        <RecapImage ref="image" :recap="recap" :part="imagePart" />
      </div>
    </div>
  </div>
</template>
