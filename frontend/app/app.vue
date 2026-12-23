<script setup lang="ts">
import { computed, onUnmounted, watch } from 'vue'
import { useImportStore } from '~/stores/import.store'
import { useSyncStore } from '~/stores/sync.store'
import { useUiStore } from '~/stores/ui'
import { useVaultStore } from '~/stores/vault.store'
import { VaultStatus } from '~/types/vault'
import { useRoute } from '#imports'

const vault = useVaultStore()
const sync = useSyncStore()
const imports = useImportStore()
const ui = useUiStore()
const route = useRoute()

const title = 'iFolio'
const description = 'Private portfolio tracker — all data encrypted at rest'

useSeoMeta({
  title,
  description,
  ogTitle: title,
  ogDescription: description,
})

const isUnlocked = computed(() => vault.status === VaultStatus.UNLOCKED || vault.status === VaultStatus.SAVING)

// Each open file gets its own Sync. The page shows at once, and the values change when the Sync ends.
watch(
  () => vault.payload,
  (payload) => {
    if (payload) void sync.startIfDue()
  },
  { immediate: true },
)

const settingsOpen = computed({
  get: () => ui.activeModal === 'auth-settings',
  set: (value: boolean) => {
    if (value) {
      ui.openModal('auth-settings')
    } else {
      ui.closeModal()
    }
  },
})

const authStatusLabel = computed(() => {
  if (imports.isSyncing) return 'Importing'
  if (vault.payload?.lastSyncSummary) return 'Ready'
  return 'Idle'
})

const bannerClasses = computed(() => {
  if (!ui.banner) return ''

  if (ui.banner.type === 'success') {
    return ['border-[var(--color-accent)]/30 bg-[var(--color-accent)]/10 text-[var(--color-accent-text)]'].join(' ')
  }

  if (ui.banner.type === 'warning') {
    return ['border-[var(--color-signal-amber)]/30 bg-[var(--color-signal-amber)]/10 text-[var(--color-signal-amber)]'].join(' ')
  }

  return ['border-[var(--color-signal-red)]/30 bg-[var(--color-signal-red)]/10 text-[var(--color-signal-red)]'].join(' ')
})

function onBeforeUnload(event: BeforeUnloadEvent) {
  if (vault.hasUnsavedChanges) {
    event.preventDefault()
    event.returnValue = ''
  }
}

if (import.meta.client) {
  window.addEventListener('beforeunload', onBeforeUnload)
}

onUnmounted(() => {
  window.removeEventListener('beforeunload', onBeforeUnload)
})

function openImportSettings() {
  navigateTo('/settings')
}

function dismissBanner() {
  ui.clearBanner()
}
</script>

<template>
  <UApp>
    <!-- Locked state: minimal page content only -->
    <template v-if="!isUnlocked">
      <NuxtPage />
    </template>

    <!-- Unlocked state: sidebar + top strip + content -->
    <template v-else>
      <!-- The app scrolls in one column below. The page itself never scrolls, so the browser shows no second scrollbar. -->
      <div class="flex h-dvh overflow-hidden">
        <!-- Desktop sidebar (hidden on mobile) -->
        <AppSidebar class="hidden md:block" />

        <!-- Mobile bottom tab bar (hidden on desktop) -->
        <div
          class="safe-area-bottom fixed right-0 bottom-0 left-0 z-50 flex h-14 items-center justify-around border-t border-(--ui-border) bg-(--ui-bg) md:hidden"
        >
          <NuxtLink
            v-for="item in [
              { label: 'Net worth', icon: 'i-lucide-landmark', to: '/net-worth' },
              { label: 'Investments', icon: 'i-lucide-chart-line', to: '/dashboard' },
              { label: 'Positions', icon: 'i-lucide-bar-chart-3', to: '/positions' },
              { label: 'Transactions', icon: 'i-lucide-arrow-left-right', to: '/transactions' },
              { label: 'Income', icon: 'i-lucide-trending-up', to: '/income' },
              { label: 'Settings', icon: 'i-lucide-settings', to: '/settings' },
            ]"
            :key="item.to"
            :to="item.to"
            class="flex flex-col items-center gap-0.5 px-3 py-1 text-xs transition-colors"
            :class="route.path === item.to || route.path.startsWith(item.to + '/') ? 'text-[var(--color-accent-text)]' : 'text-(--ui-text-muted)'"
          >
            <UIcon :name="item.icon" class="h-4 w-4" />
            {{ item.label }}
          </NuxtLink>
        </div>

        <!-- Main content area -->
        <div class="flex min-w-0 flex-1 flex-col pb-14 md:pb-0 md:pl-14">
          <AppTopStrip />

          <!-- Banner -->
          <div v-if="ui.banner" class="mx-4 mt-2" role="status">
            <div class="flex items-center justify-between rounded-sm border px-3 py-2 text-xs" :class="bannerClasses">
              <span>{{ ui.banner.message }}</span>
              <UButton label="Dismiss" size="xs" color="neutral" variant="ghost" @click="dismissBanner" />
            </div>
          </div>

          <VaultFileNotice />

          <!-- Scrollable page content -->
          <!-- `relative`: absolute children (the `sr-only` table header labels) scroll and clip with this column.
               Without it they stick to the page and stretch it, and the browser adds a second scrollbar. -->
          <div class="relative min-h-0 flex-1 overflow-y-auto">
            <UMain class="min-h-0">
              <NuxtPage />
            </UMain>
          </div>

          <AppFooter />
        </div>
      </div>
    </template>

    <!-- Auth settings modal -->
    <UModal v-model:open="settingsOpen" title="Settings" description="Import status" :ui="{ footer: 'justify-end' }">
      <template #body>
        <div class="space-y-4">
          <div class="grid gap-3 sm:grid-cols-2">
            <div class="rounded-sm border border-(--ui-border) p-3">
              <p class="text-sm text-(--ui-text-muted)">Import status</p>
              <p class="text-base font-semibold">{{ authStatusLabel }}</p>
            </div>
            <div class="rounded-sm border border-(--ui-border) p-3">
              <p class="text-sm text-(--ui-text-muted)">Imported records</p>
              <p class="text-base font-semibold">{{ vault.payload?.lastSyncSummary?.transactionsAdded ?? 0 }}</p>
            </div>
            <div class="rounded-sm border border-(--ui-border) p-3">
              <p class="text-sm text-(--ui-text-muted)">Last import</p>
              <p class="text-base font-semibold">
                {{ vault.payload?.lastSyncSummary?.completedAt ? new Date(vault.payload.lastSyncSummary.completedAt).toLocaleString() : 'Never' }}
              </p>
            </div>
            <div class="rounded-sm border border-(--ui-border) p-3">
              <p class="text-sm text-(--ui-text-muted)">Deduplicated</p>
              <p class="text-base font-semibold">{{ vault.payload?.lastSyncSummary?.deduplicatedCount ?? 0 }}</p>
            </div>
          </div>
          <p class="text-sm text-(--ui-text-muted)">Use settings to import transaction files and manage accounts.</p>
          <p v-if="imports.lastError" class="rounded-sm bg-[var(--color-signal-red)]/15 p-2 text-sm font-[var(--font-mono)] text-[var(--color-signal-red)]">
            {{ imports.lastError }}
          </p>
        </div>
      </template>
      <template #footer>
        <UButton label="Open settings" color="neutral" variant="outline" @click="openImportSettings" />
        <UButton label="Import transactions" color="primary" @click="openImportSettings" />
      </template>
    </UModal>
    <ClientOnly>
      <AppUpdatePrompt />
    </ClientOnly>
  </UApp>
</template>
