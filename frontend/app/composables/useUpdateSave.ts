import { computed, ref, shallowRef, toRaw, watch } from 'vue'
import type { Ref } from 'vue'
import { useImportStore } from '~/stores/import.store'
import { useNetWorthStore } from '~/stores/netWorth.store'
import type { BalanceEntry } from '~/stores/netWorth.store'
import { useSyncStore } from '~/stores/sync.store'
import { useVaultStore } from '~/stores/vault.store'
import { accountsOf } from '~/utils/accounts'
import type { CashChange } from '~/utils/cashUpdate'
import type { ImportOutcome } from '~/utils/importApply'
import type { FilePlan, FundMove } from '~/utils/importPlan'
import { plural, waitText } from '~/utils/importText'
import { letPageDraw } from '~/utils/letPageAnswer'

export interface ImportResult {
  files: FilePlan[]
  changes: FundMove[]
  netWorthBefore: number
  balances: Array<{ id: string; name: string; before: number }>
  symbols: string[]
}

interface Kept {
  count: number
  cleared: number
  change: number
  imported: ImportResult | null
}

export type SaveOutcome =
  | ({ kind: 'saved'; savedAt: string; downloaded: boolean; netWorth: number } & Kept)
  | { kind: 'error'; message: string; kept: Kept | null }

interface UpdateSaveSource {
  entries: Ref<readonly BalanceEntry[]>
  cash: Ref<readonly CashChange[]>
  change: Ref<number>
  date: Ref<string>
  invalidCount: Ref<number>
  typedCount: Ref<number>
  clearInputs: () => void
}

function joinResults(earlier: ImportResult | null, latest: ImportResult): ImportResult {
  if (!earlier) return latest
  const known = new Set(earlier.balances.map(({ id }) => id))
  return {
    files: [...earlier.files, ...latest.files],
    changes: [...earlier.changes, ...latest.changes],
    netWorthBefore: earlier.netWorthBefore,
    balances: [...earlier.balances, ...latest.balances.filter(({ id }) => !known.has(id))],
    symbols: [...new Set([...earlier.symbols, ...latest.symbols])],
  }
}

export function useUpdateSave(source: UpdateSaveSource) {
  const vault = useVaultStore()
  const store = useNetWorthStore()
  const imports = useImportStore()
  const sync = useSyncStore()
  const saving = ref(false)
  const outcome = shallowRef<SaveOutcome | null>(null)
  watch(
    () => vault.payload,
    () => (outcome.value = null),
    { flush: 'sync' },
  )

  const readyFiles = computed(() => (imports.plan?.files ?? []).filter((file) => file.state === 'ready'))
  const blockers = computed(() => {
    const invalid = source.invalidCount.value
    return [
      ...(invalid > 0 ? [`${plural(invalid, 'typed value')} ${invalid === 1 ? 'has' : 'have'} a red note.`] : []),
      ...(imports.plan?.files ?? []).flatMap((file) => waitText(file) ?? []),
      ...imports.openChanges.map((name) => `${name} needs a ticker.`),
    ]
  })
  const isBlocked = computed(() => blockers.value.length > 0 || imports.reading > 0)

  const retryFile = computed(() => outcome.value?.kind === 'error' && outcome.value.kept !== null)
  const hasWork = computed(() => source.typedCount.value + source.cash.value.length > 0 || imports.hasWork || retryFile.value)
  const canSave = computed(() => !saving.value && !vault.isSaving && !isBlocked.value && hasWork.value)

  function commit(calculation: ImportOutcome): ImportResult {
    const { next, plan, symbols } = calculation
    const before = new Map(accountsOf(toRaw(vault.payload)).map((account) => [account.id, account.currentBalance]))
    const netWorthBefore = store.netWorth
    const added = plan.files.flatMap((file) => (file.state === 'ready' ? file.added : []))
    const moved = plan.symbols.size === 0 ? [] : next.transactions.filter((tx) => plan.symbols.has(tx.id))
    const touched = new Set([...added, ...moved].map((tx) => tx.accountId))
    imports.commit(calculation)
    const balances = accountsOf(next).flatMap(({ id, displayName, currentBalance }) => {
      const old = before.get(id) ?? 0
      return touched.has(id) || Math.abs(currentBalance - old) >= 0.005 ? [{ id, name: displayName, before: old }] : []
    })
    return { files: plan.files, changes: plan.changes, netWorthBefore, balances, symbols }
  }

  async function saveUpdate(): Promise<void> {
    if (!canSave.value) return
    const opened = vault.payload
    const isOpen = (): boolean => vault.payload === opened
    const earlier = outcome.value
    let kept = earlier?.kind === 'error' ? earlier.kept : null
    saving.value = true
    outcome.value = null
    try {
      if (imports.hasWork) {
        await letPageDraw()
        if (!isOpen()) return
        if (isBlocked.value) {
          outcome.value = earlier
          return
        }
      }
      const entries = [...source.entries.value]
      const cash = [...source.cash.value]
      const change = source.change.value
      const date = source.date.value
      const calculation = imports.hasWork ? imports.calculate(cash.length > 0 ? { date, changes: cash } : undefined) : null
      store.checkBalances(date, entries)
      store.checkCash(date, cash)
      const imported = calculation ? joinResults(kept?.imported ?? null, commit(calculation)) : (kept?.imported ?? null)
      if (!calculation) store.saveCash(date, cash)
      store.saveBalances(date, entries)
      if (entries.length + cash.length > 0) source.clearInputs()
      const cleared = cash.filter(({ amount }) => amount === null).length
      kept = {
        count: (kept?.count ?? 0) + entries.length + cash.length - cleared,
        cleared: (kept?.cleared ?? 0) + cleared,
        change: Math.round(((kept?.change ?? 0) + change) * 100) / 100,
        imported,
      }

      try {
        await vault.saveVault()
        if (!isOpen()) return
      } catch (err) {
        if (!isOpen()) return
        const reason = err instanceof Error ? err.message : 'Save failed'
        outcome.value = { kind: 'error', message: `The update is in the open file on screen, but writing the file failed: ${reason}`, kept }
        return
      }
      outcome.value = {
        kind: 'saved',
        savedAt: vault.payload?.metadata.lastSavedAt ?? new Date().toISOString(),
        downloaded: vault.fileHandle === null || vault.lastSaveDownloaded,
        netWorth: store.netWorth,
        ...kept,
      }
      if (imported) void sync.readNewSymbols(imported.symbols)
    } catch (err) {
      outcome.value = { kind: 'error', message: err instanceof Error ? err.message : 'Could not save the update.', kept }
    } finally {
      saving.value = false
    }
  }

  return { saving, outcome, blockers, readyFiles, canSave, saveUpdate }
}
