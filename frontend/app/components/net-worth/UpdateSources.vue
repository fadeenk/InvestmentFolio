<script setup lang="ts">
import { computed } from 'vue'
import { useSyncStore } from '~/stores/sync.store'
import { useUiStore } from '~/stores/ui'
import type { SourceState } from '~/utils/syncText'
import { sourceStates, syncTime } from '~/utils/syncText'

const sync = useSyncStore()
const ui = useUiStore()

const sources = computed(() =>
  sourceStates(sync.neededSources, sync.sources, sync.lastFullSyncAt ? syncTime(sync.lastFullSyncAt, new Date(), ui.formatDate) : null),
)

const DOTS: Record<SourceState['state'], string> = {
  reading: 'bg-[var(--color-signal-blue)] motion-safe:animate-pulse',
  done: 'bg-[var(--color-accent)]',
  failed: 'bg-[var(--color-signal-amber)]',
  saved: 'bg-(--ui-text-muted)',
}
</script>

<template>
  <section aria-labelledby="update-sources-title" data-testid="update-sources" class="px-3 py-3">
    <h3 id="update-sources-title" class="text-sm font-semibold text-(--ui-text)">Updates itself</h3>
    <ul v-if="sources.length > 0" class="mt-2 grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
      <li v-for="source in sources" :key="source.id" data-testid="update-source" class="flex min-w-0 items-start gap-2 text-xs">
        <span class="mt-1 h-1.5 w-1.5 shrink-0 rounded-full" :class="DOTS[source.state]" aria-hidden="true" />
        <div class="min-w-0">
          <p class="font-medium text-(--ui-text)">{{ source.label }}</p>
          <p
            v-for="line in source.lines"
            :key="line"
            class="break-words"
            :class="source.state === 'failed' ? 'text-[var(--color-signal-amber)]' : 'text-(--ui-text-muted)'"
          >
            {{ line }}
          </p>
        </div>
      </li>
    </ul>
    <p v-else class="mt-1 text-xs text-(--ui-text-muted)">This file has no exchange connection, and no holding with a price to read.</p>
  </section>
</template>
