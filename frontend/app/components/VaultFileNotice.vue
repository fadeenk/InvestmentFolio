<script setup lang="ts">
import { ref } from 'vue'
import { useVaultStore } from '~/stores/vault.store'

const vault = useVaultStore()

const isBusy = ref(false)
const note = ref<string | null>(null)

async function run(action: () => Promise<void>, failure: string): Promise<void> {
  isBusy.value = true
  note.value = null
  try {
    await action()
  } catch {
    note.value = failure
  } finally {
    isBusy.value = false
  }
}

function reload(): Promise<void> {
  return run(async () => {
    if ((await vault.reloadFile()) === 'locked') await navigateTo('/')
  }, 'Could not read the file on disk. Another program may still be writing it. Try again in a moment.')
}

function saveCopy(): Promise<void> {
  return run(async () => {
    note.value = `Saved "${await vault.saveCopy()}" to your downloads.`
  }, 'Could not save a copy.')
}
</script>

<template>
  <div
    v-if="vault.fileChanged"
    role="alert"
    data-testid="file-changed"
    class="mx-4 mt-2 flex flex-wrap items-center justify-between gap-2 rounded-sm border px-3 py-2 text-xs"
    :class="'border-[var(--color-signal-amber)]/30 bg-[var(--color-signal-amber)]/10'"
  >
    <p class="text-[var(--color-signal-amber)]">
      Your vault file is newer on disk than here, so it was not overwritten.
      <template v-if="vault.hasUnsavedChanges">Reloading drops the changes made here. Save a copy first to keep them.</template>
      <template v-if="note"> {{ note }}</template>
    </p>
    <div class="flex gap-2">
      <UButton label="Reload the file" size="xs" color="primary" :disabled="isBusy" @click="reload" />
      <UButton label="Save a copy" size="xs" color="neutral" variant="outline" :disabled="isBusy" @click="saveCopy" />
    </div>
  </div>
</template>
