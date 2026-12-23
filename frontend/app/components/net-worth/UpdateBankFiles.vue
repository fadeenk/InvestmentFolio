<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import UpdateFileRow from '~/components/net-worth/UpdateFileRow.vue'
import { useImportStore } from '~/stores/import.store'
import { useUiStore } from '~/stores/ui'
import { FORMAT_NAMES } from '~/utils/bankFile'
import type { ImportAccount } from '~/utils/importPlan'
import { plural } from '~/utils/importText'

const imports = useImportStore()
const ui = useUiStore()

const files = computed(() => imports.plan?.files ?? [])

// ── Choose or drop ──────────────────────────────────────────────────────────

/** Kept here, because a browser can drop an input that nothing holds before the user picks. */
let picker: HTMLInputElement | null = null
function chooseFiles(): void {
  picker = document.createElement('input')
  picker.type = 'file'
  picker.multiple = true
  picker.accept = '.csv,text/csv'
  picker.addEventListener('change', () => {
    void imports.addFiles(picker?.files ?? [])
    picker = null
  })
  picker.click()
}

const isOver = ref(false)
const hasFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes('Files') ?? false

// The whole page takes a drop: a file that lands beside the zone would make the browser leave the app.
function onDragOver(event: DragEvent): void {
  if (!hasFiles(event)) return
  event.preventDefault()
  isOver.value = true
}
function onDragLeave(event: DragEvent): void {
  if (event.relatedTarget === null) isOver.value = false
}
function onDrop(event: DragEvent): void {
  if (!hasFiles(event)) return
  event.preventDefault()
  isOver.value = false
  void imports.addFiles(event.dataTransfer?.files ?? [])
}
onMounted(() => {
  window.addEventListener('dragover', onDragOver)
  window.addEventListener('dragleave', onDragLeave)
  window.addEventListener('drop', onDrop)
})
onBeforeUnmount(() => {
  window.removeEventListener('dragover', onDragOver)
  window.removeEventListener('dragleave', onDragLeave)
  window.removeEventListener('drop', onDrop)
})

// ── The accounts that files fill ────────────────────────────────────────────

const filesByAccount = computed(() => {
  const names = new Map<string, string[]>()
  for (const file of files.value) for (const { id } of file.accounts) names.set(id, [...(names.get(id) ?? []), file.name])
  return names
})

function lastRecord({ lastDate, ageDays }: ImportAccount): string {
  if (lastDate === null || ageDays === null) return 'No records yet'
  const age = ageDays === 0 ? 'today' : ageDays > 0 ? `${plural(ageDays, 'day')} old` : `in ${plural(-ageDays, 'day')}`
  return `Last record ${ui.formatDate(lastDate)}, ${age}`
}
</script>

<template>
  <section aria-labelledby="update-files-title" data-testid="update-files" class="px-3 py-3">
    <h3 id="update-files-title" class="text-sm font-semibold text-(--ui-text)">
      From a bank file <span class="text-xs font-normal text-(--ui-text-muted)">Schwab, Optum, Vestwell, or the general format</span>
    </h3>

    <div
      class="mt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-sm border border-dashed px-3 py-4 text-xs text-(--ui-text-muted)"
      :class="isOver ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/10' : 'border-(--ui-border-accented)'"
      data-testid="drop-zone"
    >
      <span>Drop all your bank files here, or</span>
      <UButton label="Choose files" icon="i-lucide-file-plus" size="xs" color="neutral" variant="outline" @click="chooseFiles" />
      <span class="basis-full text-center">The files are read in this browser and are not sent anywhere. Nothing changes before you save.</span>
    </div>

    <p v-if="imports.reading > 0" role="status" class="mt-2 flex items-center gap-1.5 text-xs text-(--ui-text-muted)">
      <UIcon name="i-lucide-loader-circle" class="h-3 w-3 motion-safe:animate-spin" />
      Reading {{ plural(imports.reading, 'file') }}
    </p>

    <ul v-if="files.length > 0" class="mt-2 divide-y divide-(--ui-border)/60" data-testid="file-list">
      <UpdateFileRow v-for="file in files" :key="file.id" :file="file" />
    </ul>

    <slot />

    <ul v-if="imports.accounts.length > 0" class="mt-2 divide-y divide-(--ui-border)/60 border-t border-(--ui-border)/60 text-xs" data-testid="import-accounts">
      <li v-for="row in imports.accounts" :key="row.account.id" class="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 py-2 sm:flex-nowrap">
        <p class="min-w-0 flex-1 break-words text-(--ui-text) sm:flex-initial sm:basis-56">{{ row.account.displayName }}</p>
        <p class="min-w-0 basis-full text-(--ui-text-muted) sm:flex-1 sm:basis-0">{{ lastRecord(row) }}</p>
        <p class="text-(--ui-text-muted) sm:text-right">
          <template v-if="filesByAccount.has(row.account.id)">{{ plural(filesByAccount.get(row.account.id)!.length, 'file') }} on the list</template>
          <template v-else>{{ FORMAT_NAMES[row.account.bank] ?? 'general' }} file: none yet</template>
        </p>
      </li>
    </ul>
    <p v-else class="mt-2 text-xs text-(--ui-text-muted)">
      No open investment account yet. Add one in <NuxtLink to="/settings" class="underline">Settings</NuxtLink>, and set its bank.
    </p>
  </section>
</template>
