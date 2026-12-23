import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useVaultStore } from './vault.store'
import { getWorkerBaseUrl } from '@/utils/worker'
import { AssetType } from '@/types/enums'
import { SyncStatus } from '@/types/vault'
import { cryptoAccountIds } from '@/utils/accounts'
import { todayISO } from '@/utils/netWorth'
import { applyLivePrices, generateBalanceHistories } from '@/utils/stockBalances'
import type { Position, PricePoint, VaultPayload } from '@/types/vault'

function getSymbolEarliestTxDate(symbol: string, transactions: VaultPayload['transactions']): string | null {
  const upper = symbol.toUpperCase()
  const dates = transactions
    .filter((t) => (t.symbol ?? '').toUpperCase() === upper)
    .map((t) => t.date)
    .filter(Boolean)
    .sort()
  return dates[0] ?? null
}

function getSymbolRange(symbol: string, cached: PricePoint[], transactions: VaultPayload['transactions']): string | null {
  const latestDate = cached.length > 0 ? cached[cached.length - 1]!.date : null
  if (isCacheFresh(latestDate)) return null

  const earliestTx = getSymbolEarliestTxDate(symbol, transactions)
  if (!earliestTx) return null

  const earliest = new Date(earliestTx)
  const now = new Date()
  const diffMs = now.getTime() - earliest.getTime()
  const diffDays = diffMs / (1000 * 60 * 60 * 24)

  if (diffDays <= 7) return '5d'
  if (diffDays <= 31) return '1mo'
  if (diffDays <= 93) return '3mo'
  if (diffDays <= 183) return '6mo'
  if (diffDays <= 365) return '1y'
  if (diffDays <= 730) return '2y'
  if (diffDays <= 1825) return '5y'
  return '10y'
}

export const useMarketStore = defineStore('market', () => {
  const vaultStore = useVaultStore()

  const syncStatus = ref<SyncStatus>(SyncStatus.IDLE)
  const progress = ref<{ current: number; total: number } | null>(null)
  const lastError = ref<string | null>(null)

  const isSyncing = computed(() => syncStatus.value === SyncStatus.IN_PROGRESS)

  async function refreshMarketData(): Promise<void> {
    if (!vaultStore.payload) return

    syncStatus.value = SyncStatus.IN_PROGRESS
    lastError.value = null

    try {
      const payload = vaultStore.payload

      // Coin prices come from the crypto Sync, so coin tickers (BTC) must not go to Yahoo as stock symbols.
      const cryptoIds = cryptoAccountIds(payload)
      const latestPositions = latestByAccountSymbol(payload.positions.filter((p) => !cryptoIds.has(p.accountId)))
      const openPositions = latestPositions.filter((p) => p.quantity > 0)

      const symbolToAssetType = new Map<string, AssetType>()
      for (const t of payload.transactions) {
        if (cryptoIds.has(t.accountId)) continue
        if (t.symbol && !symbolToAssetType.has(t.symbol)) {
          symbolToAssetType.set(t.symbol, t.assetType)
        }
      }
      for (const p of openPositions) {
        if (!symbolToAssetType.has(p.symbol)) {
          symbolToAssetType.set(p.symbol, p.assetType)
        }
      }

      const allSymbols = Array.from(symbolToAssetType.keys())
      const symbolsToFetch = allSymbols.filter((s) => symbolToAssetType.get(s) !== AssetType.CashEquivalent)

      const uniqueSymbolsToFetch = [...new Set(symbolsToFetch)]

      const base = getWorkerBaseUrl()
      if (!base) {
        throw new Error('Worker URL not configured')
      }

      const quotesRes = await fetch(`${base}/api/market/quotes?symbols=${uniqueSymbolsToFetch.join(',')}`)
      if (!quotesRes.ok) {
        const errBody = (await quotesRes.json().catch(() => ({}))) as Record<string, unknown>
        const retryAfter = errBody.retryAfter as number | undefined
        const msg = retryAfter ? `Yahoo API rate limited. Retry after ${retryAfter}s.` : `Quotes fetch failed: ${quotesRes.status}`
        throw new Error(msg)
      }
      const quotes: Record<string, { price: number; previousClose: number }> = await quotesRes.json()
      if (Object.keys(quotes).length === 0 && uniqueSymbolsToFetch.length > 0) {
        console.warn('Quotes API returned no data - prices may be stale')
      }

      progress.value = { current: 0, total: uniqueSymbolsToFetch.length }

      // The history range is sized from stock records only: crypto tickers never go to Yahoo as stock symbols.
      const stockTransactions = payload.transactions.filter((t) => !cryptoIds.has(t.accountId))

      const mergedData = new Map<string, PricePoint[]>()
      for (let i = 0; i < uniqueSymbolsToFetch.length; i++) {
        const symbol = uniqueSymbolsToFetch[i]!
        const cached = payload.priceHistory[symbol] ?? []

        const range = getSymbolRange(symbol, cached, stockTransactions)

        if (range) {
          try {
            const res = await fetch(`${base}/api/market/history?symbol=${encodeURIComponent(symbol)}&range=${range}`)
            if (!res.ok) {
              const errBody = (await res.json().catch(() => ({}))) as Record<string, unknown>
              const retryAfter = errBody.retryAfter as number | undefined
              const errMsg = retryAfter ? `Yahoo API rate limited. Retry after ${retryAfter}s.` : `History fetch failed: ${res.status}`
              throw new Error(errMsg)
            }
            const data: { symbol: string; candles: PricePoint[] } = await res.json()

            const freshMap = new Map<string, PricePoint>()
            for (const point of data.candles) {
              freshMap.set(point.date, point)
            }

            mergedData.set(symbol, mergeCachedWithFresh(cached, freshMap))
          } catch (err) {
            console.warn(`Failed to fetch historical data for ${symbol}, using cached`, err)
            mergedData.set(symbol, [...cached])
          }
        } else {
          mergedData.set(symbol, [...cached])
        }

        progress.value = { current: i + 1, total: uniqueSymbolsToFetch.length }
      }

      vaultStore.mutatePayload((p) => {
        for (const [symbol, points] of mergedData) {
          p.priceHistory[symbol] = points
        }
      })

      vaultStore.mutatePayload((p) => {
        const live = new Map(Object.entries(quotes).flatMap(([symbol, q]) => (q?.price > 0 ? [[symbol, { ...q, date: todayISO() }] as const] : [])))
        applyLivePrices(p, live)
        generateBalanceHistories(p)
      })

      if (vaultStore.fileHandle) {
        // No click is near after the price reads, so a file the browser will not write stays marked as changed: no download, and the handle stays.
        await vaultStore.saveVault({ background: true }).catch(() => {})
      }

      syncStatus.value = SyncStatus.SUCCESS
      progress.value = null
    } catch (err) {
      lastError.value = err instanceof Error ? err.message : 'Market data sync failed'
      syncStatus.value = SyncStatus.ERROR
      progress.value = null
    }
  }

  return {
    syncStatus,
    progress,
    lastError,
    isSyncing,
    refreshMarketData,
  }
})

function latestByAccountSymbol(positions: Position[]): Position[] {
  const seen = new Map<string, Position>()
  for (const p of positions) {
    const key = `${p.accountId}::${p.symbol}`
    seen.set(key, p)
  }
  return Array.from(seen.values())
}

function mergeCachedWithFresh(cached: PricePoint[], fresh: Map<string, PricePoint>): PricePoint[] {
  const merged = new Map<string, PricePoint>()
  for (const point of cached) {
    merged.set(point.date, { ...point })
  }
  for (const [, point] of fresh) {
    merged.set(point.date, { ...point })
  }
  return Array.from(merged.values()).sort((a, b) => a.date.localeCompare(b.date))
}

function isCacheFresh(latestDate: string | null): boolean {
  if (!latestDate) return false
  const now = new Date()
  const latest = new Date(latestDate)
  const diffMs = now.getTime() - latest.getTime()
  const diffDays = diffMs / (1000 * 60 * 60 * 24)
  return diffDays <= 1.5
}
