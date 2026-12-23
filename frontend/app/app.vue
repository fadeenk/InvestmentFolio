<script setup lang="ts">
import { computed, onUnmounted, watch } from 'vue'
import { useSyncStore } from '~/stores/sync.store'
import { useVaultStore } from '~/stores/vault.store'
import { VaultStatus } from '~/types/vault'

const vault = useVaultStore()
const sync = useSyncStore()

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
        <AppBottomBar class="md:hidden" />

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
