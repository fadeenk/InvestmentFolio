<script setup lang="ts">
import { computed } from 'vue'
import { NAV_ITEMS, isActiveRoute } from '~/utils/navigation'
import { useRoute } from '#imports'

/** The menu of a phone. Each page is 1 tap away, or 2 through "More". */
const route = useRoute()

const barItems = NAV_ITEMS.filter((item) => item.isInBar)
const moreItems = computed(() =>
  NAV_ITEMS.filter((item) => !item.isInBar).map(({ label, icon, to }) => ({ label, icon, to, active: isActiveRoute(route.path, to) })),
)
/** The page that is open, when it is in the menu: its name takes the place of "More". */
const openInMore = computed(() => moreItems.value.find((item) => item.active))

const itemClass = 'flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 self-stretch px-0.5 text-xs transition-colors'
const colorClass = (isActive: boolean): string => (isActive ? 'text-[var(--color-accent-text)]' : 'text-(--ui-text-muted)')
</script>

<template>
  <nav
    aria-label="Pages"
    data-testid="bottom-bar"
    class="safe-area-bottom fixed right-0 bottom-0 left-0 z-50 flex h-14 items-center border-t border-(--ui-border) bg-(--ui-bg)"
  >
    <NuxtLink v-for="item in barItems" :key="item.to" :to="item.to" :class="[itemClass, colorClass(isActiveRoute(route.path, item.to))]">
      <UIcon :name="item.icon" class="h-4 w-4 shrink-0" />
      <span class="whitespace-nowrap">{{ item.label }}</span>
    </NuxtLink>
    <UDropdownMenu :items="moreItems" :content="{ side: 'top', align: 'end', sideOffset: 8 }" :ui="{ content: 'min-w-44' }">
      <button type="button" class="cursor-pointer" :class="[itemClass, colorClass(openInMore !== undefined)]" aria-label="More pages">
        <UIcon :name="openInMore?.icon ?? 'i-lucide-ellipsis'" class="h-4 w-4 shrink-0" />
        <span class="whitespace-nowrap">{{ openInMore?.label ?? 'More' }}</span>
      </button>
    </UDropdownMenu>
  </nav>
</template>
