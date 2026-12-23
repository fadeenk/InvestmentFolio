import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useDataStore } from './data.store'
import { useUiStore } from './ui'
import { useVaultStore } from './vault.store'
import { Bank, ImportSource } from '@/types/enums'
import { SyncStatus } from '@/types/vault'
import { parseCsvText, getCsvSchemaForAccount, toTransactionType, toAssetType, normalizeDate } from '@/utils/csv'
import type { NewTransaction } from '@/utils/importMatch'
import { placeVestwellRows, readVestwellCsv } from '@/utils/vestwell'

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
  }
})
