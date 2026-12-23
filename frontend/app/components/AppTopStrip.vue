<script setup lang="ts">
import { useVaultStore } from '~/stores/vault.store'
import { computed } from 'vue'
import { useRoute } from '#imports'

const vault = useVaultStore()
const route = useRoute()
const colorMode = useColorMode()

const isDark = computed(() => colorMode.value === 'dark')

const pageName = computed(() => {
  const path = route.path.replace(/^\/|\/$/g, '')
  // The Investments page keeps its old path, so bookmarks still work.
  const name = path || 'dashboard'
  return name === 'dashboard' ? 'investments' : name
})

function toggleColorMode() {
  colorMode.value = isDark.value ? 'light' : 'dark'
}

function lockVault() {
  vault.lockVault()
  navigateTo('/')
}
</script>

<template>
  <!-- On a phone the status has its own line, so the name of a failed source is readable. -->
  <div class="flex flex-wrap items-center gap-x-3 border-b border-(--ui-border) bg-(--ui-bg-elevated) px-4 sm:flex-nowrap">
    <div class="flex h-10 shrink-0 items-center gap-2 text-xs text-(--ui-text-muted)">
      <NuxtLink to="/" class="transition-colors hover:text-(--ui-text)">~</NuxtLink>
      <span>/</span>
      <span class="text-(--ui-text)">{{ pageName }}</span>
    </div>
    <SyncStatus class="order-last w-full pb-2 sm:order-none sm:ml-auto sm:w-auto sm:pb-0" />
    <div class="ml-auto flex shrink-0 items-center gap-3 sm:ml-0">
      <UButton
        :icon="isDark ? 'i-lucide-moon' : 'i-lucide-sun'"
        size="xs"
        color="neutral"
        variant="ghost"
        :aria-label="isDark ? 'Switch to light mode' : 'Switch to dark mode'"
        @click="toggleColorMode"
      />
      <UButton icon="i-lucide-lock" size="xs" color="neutral" variant="ghost" aria-label="Lock vault" @click="lockVault" />
    </div>
  </div>
</template>
