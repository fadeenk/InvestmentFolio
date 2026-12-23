import { defineStore } from 'pinia'
import { computed, ref, shallowRef, toRaw, watch } from 'vue'
import { useDataStore } from './data.store'
import { useSyncStore } from './sync.store'
import { useUiStore } from './ui'
import { useVaultStore } from './vault.store'
import { Bank, ImportSource } from '@/types/enums'
import { SyncStatus } from '@/types/vault'
import type { PricePoint, VaultPayload } from '@/types/vault'
import { readBankFile } from '@/utils/bankFile'
import type { BankFile } from '@/utils/bankFile'
import { randomUUID } from '@/utils/crypto'
import { parseCsvText, getCsvSchemaForAccount, toTransactionType, toAssetType, normalizeDate } from '@/utils/csv'
import { applyImport } from '@/utils/importApply'
import type { ImportOutcome } from '@/utils/importApply'
import type { NewTransaction } from '@/utils/importMatch'
import { importAccounts, parseTicker, planImport, savedFunds } from '@/utils/importPlan'
import type { FundTickers, ImportAccount, ImportPlan, SavedFund, SharePrice, StagedFile } from '@/utils/importPlan'
import { letPageAnswer } from '@/utils/letPageAnswer'
import { todayISO } from '@/utils/netWorth'
import { placeVestwellRows, readVestwellCsv } from '@/utils/vestwell'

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

export interface SyncSummary {
  startedAt: string
  completedAt: string | null
  accountsSynced: number
  transactionsAdded: number
  positionsUpdated: number
  deduplicatedCount: number
  errors: string[]
}

export const useImportStore = defineStore('import', () => {
  const vaultStore = useVaultStore()
  const uiStore = useUiStore()
  const dataStore = useDataStore()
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
    if (checks.value[name]?.ticker === ticker) return
    checks.value[name] = { ticker, state: 'reading', filePrice: sample, close: null }
    const answer = await syncStore.readClose(ticker, sample.date)
    const check = checks.value[name]
    if (check?.ticker !== ticker) return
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

  const syncStatus = ref<SyncStatus>(SyncStatus.IDLE)
  const lastSyncSummary = ref<SyncSummary | null>(null)
  const lastError = ref<string | null>(null)

  const isSyncing = computed(() => syncStatus.value === SyncStatus.IN_PROGRESS)

  // ── CSV Import ─────────────────────────────────────────────────────────────

  async function importCsv(file: File, accountId: string): Promise<{ added: number; duplicates: number; errors: string[] }> {
    if (!vaultStore.payload) {
      return { added: 0, duplicates: 0, errors: ['Vault must be unlocked before importing transactions'] }
    }

    syncStatus.value = SyncStatus.IN_PROGRESS
    lastError.value = null

    const startedAt = new Date().toISOString()
    const errors: string[] = []

    try {
      const text = await file.text()
      const account = vaultStore.accounts.find((item) => item.id === accountId)
      if (account?.bank === Bank.VESTWELL) return importVestwell(text, startedAt)

      let rows = parseCsvText(text)

      if (rows.length === 0) throw new Error('CSV file does not contain data rows')

      const schema = getCsvSchemaForAccount(account)

      const firstRow = rows[0] ?? {}
      const missingColumns = schema.requiredColumns.filter((column) => !(column in firstRow))
      if (missingColumns.length > 0) throw new Error(`Missing required CSV columns: ${missingColumns.join(', ')}`)

      rows = schema.filterRow ? rows.filter(schema.filterRow) : rows
      const incoming: NewTransaction[] = []

      for (const row of rows) {
        try {
          const parsed = schema.mapRow(row)

          incoming.push({
            externalId: parsed.externalId,
            accountId,
            type: toTransactionType(parsed.rawType),
            assetType: toAssetType(parsed.assetType, parsed.description),
            symbol: parsed.symbol,
            description: parsed.description,
            quantity: parsed.quantity,
            price: parsed.price,
            date: normalizeDate(parsed.date),
            fees: parsed.fees,
            importSource: ImportSource.CSV_IMPORT,
            notes: parsed.notes,
            matchedLotIds: [],
            ...(parsed.securityTransfer ? { securityTransfer: parsed.securityTransfer } : {}),
          })
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Unknown CSV parse error'
          errors.push(message)
        }
      }

      const added = dataStore.insertMany(incoming)
      const duplicates = incoming.length - added

      vaultStore.mutatePayload((p) => {
        p.lastSyncSummary = {
          startedAt,
          completedAt: new Date().toISOString(),
          accountsSynced: 0,
          transactionsAdded: added,
          positionsUpdated: 0,
          deduplicatedCount: duplicates,
          errors,
        }
      })

      syncStatus.value = SyncStatus.SUCCESS

      if (errors.length > 0) {
        uiStore.setBanner('warning', `Imported ${added} transactions with ${errors.length} row errors.`)
      } else {
        uiStore.setBanner('success', `Imported ${added} transactions.`)
      }

      return { added, duplicates, errors }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'CSV import failed'
      lastError.value = message
      syncStatus.value = SyncStatus.ERROR
      uiStore.setBanner('error', message)
      return { added: 0, duplicates: 0, errors: [message] }
    }
  }

  /**
   * A Vestwell file fills the Traditional and the Roth 401(k) of the vault by its Funding Source column, whichever
   * Vestwell account was picked. The file is read in full before anything is saved: one bad row imports nothing.
   */
  function importVestwell(text: string, startedAt: string): { added: number; duplicates: number; errors: string[] } {
    const parsed = readVestwellCsv(text)
    const placed = parsed.ok ? placeVestwellRows(parsed.file.rows, vaultStore.accounts) : parsed
    if (!parsed.ok || !placed.ok) {
      const errors = placed.ok ? [] : placed.errors
      lastError.value = errors.join(' ')
      syncStatus.value = SyncStatus.ERROR
      uiStore.setBanner('error', 'The Vestwell file was rejected and nothing was imported.')
      return { added: 0, duplicates: 0, errors }
    }

    const { transactions } = placed
    const { prices, proxies, unmapped } = parsed.file
    // Prices and stand-in funds go in first so the Positions that the import builds use the file's prices.
    vaultStore.mutatePayload((p) => {
      for (const [symbol, points] of Object.entries(prices)) {
        const byDate = new Map((p.priceHistory[symbol] ?? []).map((point) => [point.date, point]))
        for (const point of points) byDate.set(point.date, point)
        p.priceHistory[symbol] = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
      }
      for (const [symbol, proxy] of Object.entries(proxies)) {
        p.fundOverrides[symbol] ??= { proxy }
      }
    })

    const added = dataStore.insertMany(transactions)
    const duplicates = transactions.length - added
    vaultStore.mutatePayload((p) => {
      p.lastSyncSummary = {
        startedAt,
        completedAt: new Date().toISOString(),
        accountsSynced: added > 0 ? new Set(transactions.map((t) => t.accountId)).size : 0,
        transactionsAdded: added,
        positionsUpdated: 0,
        deduplicatedCount: duplicates,
        errors: [],
      }
    })
    syncStatus.value = SyncStatus.SUCCESS
    const overrides = vaultStore.payload?.fundOverrides ?? {}
    const needStandIn = unmapped.filter((symbol) => !overrides[symbol]?.proxy)
    if (needStandIn.length > 0) {
      uiStore.setBanner(
        'warning',
        `Imported ${added} Vestwell transactions. No stand-in fund is known for ${needStandIn.join(', ')}: set one on the Allocation page for the look-inside-funds data.`,
      )
    } else {
      uiStore.setBanner('success', `Imported ${added} Vestwell transactions.`)
    }
    return { added, duplicates, errors: [] }
  }

  return {
    syncStatus,
    lastSyncSummary,
    lastError,
    isSyncing,
    importCsv,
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
