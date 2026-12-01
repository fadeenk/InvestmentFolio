<script setup lang="ts">
import { ref } from 'vue'
import { useNetWorthStore } from '~/stores/netWorth.store'

const store = useNetWorthStore()

const newName = ref('')
const editId = ref<string | null>(null)
const editName = ref('')
const error = ref<string | null>(null)

function run(action: () => void): void {
  error.value = null
  try {
    action()
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Could not save.'
  }
}

function add(): void {
  run(() => {
    store.addOwner(newName.value)
    newName.value = ''
  })
}

function startRename(id: string, name: string): void {
  editId.value = id
  editName.value = name
}

function saveRename(): void {
  const id = editId.value
  if (!id) return
  run(() => {
    store.renameOwner(id, editName.value)
    editId.value = null
  })
}

function remove(id: string): void {
  run(() => store.removeOwner(id))
}
</script>

<template>
  <section>
    <h2 class="text-2xs mb-3 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Owners</h2>
    <p class="mb-3 text-xs text-(--ui-text-muted)">Each asset and each debt has one owner, for example Me, Joint or a company.</p>
    <div class="space-y-2">
      <div v-for="owner in store.owners" :key="owner.id" class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-2">
        <div v-if="editId === owner.id" class="flex flex-wrap items-center gap-2">
          <UInput v-model="editName" size="xs" variant="outline" color="neutral" aria-label="Owner name" @keydown.enter.prevent="saveRename" />
          <UButton label="Save" size="xs" color="primary" @click="saveRename" />
          <UButton label="Cancel" size="xs" color="neutral" variant="outline" @click="editId = null" />
        </div>
        <div v-else class="flex items-center justify-between gap-2">
          <p class="text-sm font-medium text-(--ui-text)">
            {{ owner.name }} <span class="text-2xs text-(--ui-text-muted)">({{ store.ownerUsage(owner.id) }} items)</span>
          </p>
          <div class="flex gap-1">
            <UButton label="Rename" size="xs" color="neutral" variant="ghost" :aria-label="`Rename ${owner.name}`" @click="startRename(owner.id, owner.name)" />
            <UButton label="Delete" size="xs" color="neutral" variant="ghost" :aria-label="`Delete ${owner.name}`" @click="remove(owner.id)" />
          </div>
        </div>
      </div>
    </div>
    <div class="mt-3 flex flex-wrap items-center gap-2">
      <UInput
        v-model="newName"
        placeholder="New owner name"
        size="xs"
        variant="outline"
        color="neutral"
        aria-label="New owner name"
        @keydown.enter.prevent="add"
      />
      <UButton label="Add owner" size="xs" color="primary" :disabled="newName.trim() === ''" @click="add" />
    </div>
    <p v-if="error" role="alert" class="mt-2 text-xs text-[var(--color-signal-red)]">{{ error }}</p>
  </section>
</template>
