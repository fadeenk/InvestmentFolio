import { defineStore } from 'pinia'
import { computed, ref, shallowRef, toRaw, watch } from 'vue'
import { useSyncStore } from './sync.store'
import { useVaultStore } from './vault.store'
import type { PricePoint, VaultPayload } from '@/types/vault'
import { readBankFile } from '@/utils/bankFile'
import type { BankFile } from '@/utils/bankFile'
import { randomUUID } from '@/utils/crypto'
import { applyImport } from '@/utils/importApply'
import type { ImportOutcome } from '@/utils/importApply'
import { importAccounts, parseTicker, planImport, savedFunds } from '@/utils/importPlan'
import type { FundTickers, ImportAccount, ImportPlan, SavedFund, SharePrice, StagedFile } from '@/utils/importPlan'
import { letPageAnswer } from '@/utils/letPageAnswer'
import { todayISO } from '@/utils/netWorth'

/** A ticker whose close is further than this from the share price in the file is probably another fund. */
const MAX_PRICE_GAP = 0.05

export interface TickerEntry {
  text: string
  /** The user said that the fund has no ticker. */
  hasNone: boolean
}

export interface PriceCheck {
  ticker: string
  /** `unknown`: there was no answer, or no price near the day. */
  state: 'reading' | 'match' | 'far' | 'unlisted' | 'unknown'
  filePrice: SharePrice
  close: PricePoint | null
}

export const useImportStore = defineStore('import', () => {
  const vaultStore = useVaultStore()
  const syncStore = useSyncStore()

  // ── The listed bank files ──────────────────────────────────────────────────

  // The rows stay raw: a file can hold thousands, and nothing changes them.
  const files = shallowRef<StagedFile[]>([])
  /** Files that are still being read. */
  const reading = ref(0)
  /** What the user typed for each fund name: a new one, or a saved one that is open for a change. */
  const entries = ref<Record<string, TickerEntry>>({})
  /** The price of each typed ticker beside the share price in the file. */
  const checks = ref<Record<string, PriceCheck>>({})
  /** Counts the resets, so a file that was still being read does not come into the next vault file. */
  let session = 0

  function reset(): void {
    session++
    files.value = []
    reading.value = 0
    entries.value = {}
    checks.value = {}
  }

  // A reload of the same file keeps the list: `payload` goes from one object to the next. A lock empties it.
  watch(
    () => vaultStore.payload === null,
    (isLocked) => isLocked && reset(),
    { flush: 'sync' },
  )

  const answers = computed<FundTickers>(() =>
    Object.fromEntries(
      Object.entries(entries.value).flatMap(([name, entry]): Array<[string, string | null]> => {
        if (entry.hasNone) return [[name, null]]
        const parsed = parseTicker(entry.text)
        return parsed && 'ticker' in parsed ? [[name, parsed.ticker]] : []
      }),
    ),
  )

  /** The payload without its proxies: the calculations read every record. `revision` tells when it changed. */
  function rawPayload(): VaultPayload | null {
    void vaultStore.revision
    return vaultStore.payload ? toRaw(vaultStore.payload) : null
  }

  const plan = computed<ImportPlan | null>(() => {
    const p = rawPayload()
    return p ? planImport(p, files.value, answers.value, todayISO()) : null
  })
  const funds = computed<SavedFund[]>(() => {
    const p = rawPayload()
    return p ? savedFunds(p) : []
  })
  const accounts = computed<ImportAccount[]>(() => {
    const p = rawPayload()
    return p ? importAccounts(p, todayISO()) : []
  })

  /** Saved tickers that are open for a change, with no valid answer. */
  const openChanges = computed(() => funds.value.filter(({ name }) => entries.value[name] && answers.value[name] === undefined).map(({ name }) => name))
  /** Everything that the user still has to answer before the save. */
  const waiting = computed(
    () => openChanges.value.length + (plan.value?.files ?? []).filter((file) => file.state === 'needs-account' || file.state === 'needs-ticker').length,
  )
  /** A file or a changed ticker can go in. */
  const hasWork = computed(() => plan.value !== null && (plan.value.changes.length > 0 || plan.value.files.some((file) => file.state === 'ready')))

  async function addFiles(list: Iterable<File>): Promise<void> {
    const mine = session
    const dropped = [...list]
    reading.value += dropped.length
    for (const file of dropped) {
      const content: BankFile = await readBankFile(file).catch(() => ({
        kind: 'rejected' as const,
        bank: null,
        reasons: ['The browser could not read this file. A folder cannot go in, and a file must still be in its place.'],
      }))
      if (mine !== session) return
      files.value = [...files.value, { id: randomUUID(), name: file.name, content, accountId: null }]
      reading.value--
      await letPageAnswer()
      if (mine !== session) return
    }
  }

  function removeFile(id: string): void {
    files.value = files.value.filter((file) => file.id !== id)
  }

  function pickAccount(id: string, accountId: string | null): void {
    files.value = files.value.map((file) => (file.id === id ? { ...file, accountId } : file))
  }

  // ── Fund tickers ───────────────────────────────────────────────────────────

  /** Null: the fund has no ticker. */
  function setTicker(name: string, text: string | null): void {
    entries.value[name] = { text: text ?? entries.value[name]?.text ?? '', hasNone: text === null }
  }

  function changeTicker(name: string): void {
    const ticker = vaultStore.payload?.fundTickers?.[name]
    if (ticker !== undefined) entries.value[name] = { text: ticker ?? '', hasNone: ticker === null }
  }

  function cancelTicker(name: string): void {
    Reflect.deleteProperty(entries.value, name)
    Reflect.deleteProperty(checks.value, name)
  }

  /** Compare the price of a typed ticker with the share price in the file, because a mistyped ticker gives a wrong balance. */
  async function checkTicker(name: string): Promise<void> {
    const ticker = answers.value[name]
    const asked = plan.value?.files.flatMap((file) => file.questions).find((question) => question.name === name)
    const sample = asked ? asked.sample : funds.value.find((fund) => fund.name === name)?.sample
    if (!ticker || !sample) {
      Reflect.deleteProperty(checks.value, name)
      return
    }
    const last = checks.value[name]
    const isSame = last?.ticker === ticker && last.filePrice.date === sample.date && last.filePrice.price === sample.price
    if (isSame && last.state !== 'unknown') return
    const asking: PriceCheck = { ticker, state: 'reading', filePrice: sample, close: null }
    checks.value[name] = asking
    const answer = await syncStore.readClose(ticker, sample.date)
    const check = checks.value[name]
    if (!check || toRaw(check) !== asking) return
    if (answer === null) check.state = 'unknown'
    else if (answer === 'unlisted') check.state = 'unlisted'
    else Object.assign(check, { close: answer, state: Math.abs(answer.close / sample.price - 1) > MAX_PRICE_GAP ? 'far' : 'match' })
  }

  // ── The save ───────────────────────────────────────────────────────────────

  /** What the listed files do to the open data of this moment. It changes nothing, and throws while a file waits. */
  function calculate(): ImportOutcome | null {
    const p = rawPayload()
    return p ? applyImport(p, files.value, answers.value, new Date().toISOString(), todayISO()) : null
  }

  /** Put a calculation into the open data. A file that has no account to go to stays on the list. */
  function commit(outcome: ImportOutcome): void {
    vaultStore.mutatePayload((p) => Object.assign(p, outcome.next))
    const isDone = new Set(outcome.plan.files.filter((file) => file.state !== 'no-account').map((file) => file.id))
    files.value = files.value.filter((file) => !isDone.has(file.id))
    entries.value = Object.fromEntries(Object.entries(entries.value).filter(([name]) => outcome.plan.tickers[name] === undefined))
  }

  return {
    files,
    reading,
    entries,
    checks,
    plan,
    funds,
    accounts,
    openChanges,
    waiting,
    hasWork,
    addFiles,
    removeFile,
    pickAccount,
    setTicker,
    changeTicker,
    cancelTicker,
    checkTicker,
    calculate,
    commit,
    reset,
  }
})
