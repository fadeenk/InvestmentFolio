<script setup lang="ts">
import { computed, onUnmounted, watch } from 'vue'
import { useSyncStore } from '~/stores/sync.store'
import { useVaultStore } from '~/stores/vault.store'
import { VaultStatus } from '~/types/vault'
import { useRoute } from '#imports'

const vault = useVaultStore()
const sync = useSyncStore()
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

    <ClientOnly>
      <AppUpdatePrompt />
    </ClientOnly>
  </UApp>
</template>
