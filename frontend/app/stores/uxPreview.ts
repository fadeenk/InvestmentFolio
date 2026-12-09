import { defineStore } from 'pinia'
import { ref } from 'vue'

/** Preview only: which UX upgrade is on. 'now' is today's app. Step 5 of ux-upgrade.md removes this store. */
export type UxChoice = 'now' | '1' | '2' | '3'

export const useUxPreviewStore = defineStore('uxPreview', () => {
  const choice = ref<UxChoice>('now')
  return { choice }
})
