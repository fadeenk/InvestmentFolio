import { computed, ref } from 'vue'
import type { Ref } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { useNetWorthStore } from '~/stores/netWorth.store'
import type { BalanceEntry } from '~/stores/netWorth.store'
import { useVaultStore } from '~/stores/vault.store'

/** What the last save did. `kept` is set when the values are in the open file but the file was not saved. */
export type SaveOutcome =
  | { kind: 'saved'; count: number; savedAt: string; downloaded: boolean; netWorth: number; change: number }
  | { kind: 'error'; message: string; kept: { count: number; change: number } | null }

// Module state: while the file is saved, the app shell hides the page and builds it again, so the page cannot keep these.
const saving = ref(false)
const outcome = ref<SaveOutcome | null>(null)

interface UpdateSaveSource {
  entries: Ref<readonly BalanceEntry[]>
  /** Net worth change of `entries`. */
  change: Ref<number>
  date: Ref<string>
  invalidCount: Ref<number>
  typedCount: Ref<number>
  /** Empty the typed text once the values are saved. */
  clearInputs: () => void
}

/** Upgrade 1: save the typed values and the vault file with one action. */
export function useUpdateSave(source: UpdateSaveSource) {
  const vault = useVaultStore()
  const store = useNetWorthStore()

  onBeforeRouteLeave(() => {
    outcome.value = null
  })

  const retryFile = computed(() => outcome.value?.kind === 'error' && outcome.value.kept !== null)
  const canSave = computed(() => !saving.value && source.invalidCount.value === 0 && (source.typedCount.value > 0 || retryFile.value))

  async function saveUpdate(): Promise<void> {
    if (!canSave.value) return
    const kept = outcome.value?.kind === 'error' ? outcome.value.kept : null
    const entries = [...source.entries.value]
    const count = (kept?.count ?? 0) + entries.length
    const change = Math.round(((kept?.change ?? 0) + source.change.value) * 100) / 100
    saving.value = true
    outcome.value = null
    try {
      if (entries.length > 0) {
        store.saveBalances(source.date.value, entries)
        source.clearInputs()
      }
      try {
        await vault.saveVault()
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Save failed'
        outcome.value = { kind: 'error', message: `The values are saved in the open file, but the file was not saved: ${reason}`, kept: { count, change } }
        return
      }
      outcome.value = {
        kind: 'saved',
        count,
        savedAt: vault.payload?.metadata.lastSavedAt ?? new Date().toISOString(),
        downloaded: vault.fileHandle === null,
        netWorth: store.netWorth,
        change,
      }
    } catch (err) {
      outcome.value = { kind: 'error', message: err instanceof Error ? err.message : 'Could not save the values.', kept: null }
    } finally {
      saving.value = false
    }
  }

  return { saving, outcome, canSave, saveUpdate }
}
