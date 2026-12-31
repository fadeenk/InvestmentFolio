<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useSyncStore } from '~/stores/sync.store'
import type { SyncView } from '~/stores/sync.store'
import { useUiStore } from '~/stores/ui'
import { useVaultStore } from '~/stores/vault.store'
import { isActiveRoute } from '~/utils/navigation'
import { newestPriceDay, sourceLines, syncHeadline, syncTime } from '~/utils/syncText'
import { useRoute } from '#imports'

const sync = useSyncStore()
const vault = useVaultStore()
const ui = useUiStore()
const route = useRoute()

const isOnRecap = computed(() => isActiveRoute(route.path, '/recap'))
const isPanelOpen = ref(false)
watch(isOnRecap, (isOpen) => {
  if (isOpen) isPanelOpen.value = false
})

const now = ref(new Date())
let clock: ReturnType<typeof setInterval> | undefined
onMounted(() => (clock = setInterval(() => (now.value = new Date()), 60_000)))
onBeforeUnmount(() => clearInterval(clock))

const headline = computed(() =>
  syncHeadline({
    view: sync.view,
    sources: sync.sources,
    lastError: sync.lastError,
    lastFullSyncAt: sync.lastFullSyncAt,
    newestPriceDay: newestPriceDay(vault.payload?.priceHistory ?? {}),
    now: now.value,
    formatDate: ui.formatDate,
    namesSources: !isOnRecap.value,
  }),
)
const announced = computed(() => (sync.view === 'updating' ? 'Updating' : headline.value))
const lastFull = computed(() => (sync.lastFullSyncAt ? syncTime(sync.lastFullSyncAt, now.value, ui.formatDate) : null))

const DOTS: Partial<Record<SyncView, string>> = {
  updating: 'bg-[var(--color-signal-blue)] motion-safe:animate-pulse',
  fresh: 'bg-[var(--color-accent)]',
  failed: 'bg-[var(--color-signal-amber)]',
}
const dotClass = computed(() => DOTS[sync.view] ?? 'bg-(--ui-text-muted)')
const isFailed = computed(() => sync.view === 'failed')
const STATUS_CLASS = [
  '-mx-1.5 flex min-h-6 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-sm px-1.5',
  'text-left text-xs text-(--ui-text-muted) hover:text-(--ui-text) sm:flex-initial',
]
</script>

<template>
  <div class="flex min-w-0 items-center gap-2">
    <span class="sr-only" role="status">{{ announced }}</span>
    <UPopover v-model:open="isPanelOpen" :content="{ align: 'end' }">
      <button type="button" :class="STATUS_CLASS" data-testid="sync-details">
        <span class="h-1.5 w-1.5 shrink-0 rounded-full" :class="dotClass" aria-hidden="true" />
        <span class="truncate" data-testid="sync-status">{{ headline }}</span>
        <span class="sr-only">Show details</span>
      </button>
      <template #content>
        <div class="max-h-96 w-80 max-w-[calc(100vw-2rem)] space-y-3 overflow-y-auto p-3 text-xs" data-testid="sync-panel">
          <p class="text-(--ui-text)">{{ headline }}</p>
          <p v-if="sync.lastError" class="text-[var(--color-signal-red)]">{{ sync.lastError }}</p>
          <dl v-if="sync.sources.length > 0 || sync.fromFile.length > 0" class="space-y-2">
            <div v-for="source in sync.sources" :key="source.id" data-testid="sync-source">
              <dt class="font-medium text-(--ui-text)">{{ source.label }}</dt>
              <dd
                v-for="line in sourceLines(source)"
                :key="line"
                class="break-words"
                :class="source.state === 'failed' ? 'text-[var(--color-signal-amber)]' : 'text-(--ui-text-muted)'"
              >
                {{ line }}
              </dd>
            </div>
            <div v-for="fund in sync.fromFile" :key="fund.symbol" data-testid="sync-from-file">
              <dt class="font-medium text-(--ui-text)">{{ fund.symbol }}</dt>
              <dd class="text-(--ui-text-muted)">
                Price from your file<template v-if="fund.date">, {{ ui.formatDate(fund.date) }}</template>
              </dd>
            </div>
          </dl>
          <p v-else-if="sync.view === 'empty'" class="text-(--ui-text-muted)">This file has no holding with a price to read, and no exchange connection.</p>
          <p v-else class="text-(--ui-text-muted)">A Sync reads new exchange records, prices and fund data.</p>
          <p v-if="lastFull" class="text-(--ui-text-muted)">Last full Sync: {{ lastFull }}</p>
          <UButton v-if="isFailed" label="Sync everything" size="xs" color="neutral" variant="outline" @click="sync.start()" />
        </div>
      </template>
    </UPopover>
    <UButton v-if="isFailed" label="Try again" size="xs" color="primary" variant="outline" class="shrink-0" @click="sync.retryFailed()" />
    <UButton
      v-else
      label="Sync"
      icon="i-lucide-refresh-cw"
      size="xs"
      color="neutral"
      variant="outline"
      class="shrink-0"
      :loading="sync.isRunning"
      :disabled="sync.isRunning"
      @click="sync.start()"
    />
  </div>
</template>
