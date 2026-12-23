import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useVaultStore } from './vault.store'
import { getWorkerBaseUrl } from '@/utils/worker'
import { AssetKind, AssetType, ValuationMode } from '@/types/enums'
import { SyncStatus } from '@/types/vault'
import { accountsOf, cryptoAccountIds } from '@/utils/accounts'
import { todayISO } from '@/utils/netWorth'
import { positionCost, positionGain } from '@/utils/positionCost'
import { refreshLotValues, sharesDelta, transactionCashDelta } from '@/utils/stockLedger'
import type { BalancePoint, Position, PricePoint, VaultPayload } from '@/types/vault'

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
      const cashEqSymbols = new Set(allSymbols.filter((s) => symbolToAssetType.get(s) === AssetType.CashEquivalent))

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
        generateBalanceHistories(p, symbolToAssetType)
      })

      vaultStore.mutatePayload((p) => {
        updatePositionPrices(p, cashEqSymbols, quotes, cryptoAccountIds(p))
        refreshLotValues(p)
      })

      if (vaultStore.fileHandle) {
        // No click is near after the price reads, so a file the browser will not write stays marked as changed: no download, and the handle stays.
        await vaultStore.saveVault({ downloadFallback: false }).catch(() => {})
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

function getCloseForSymbol(symbol: string, date: string, priceHistory: VaultPayload['priceHistory'], symbolToAssetType: Map<string, AssetType>): number {
  if (symbolToAssetType.get(symbol) === AssetType.CashEquivalent) return 1
  const prices = priceHistory[symbol] ?? []
  const point = prices.find((p) => p.date === date)
  if (typeof point?.close === 'number') return point.close
  for (let i = prices.length - 1; i >= 0; i--) {
    const close = prices[i]!.close
    if (prices[i]!.date < date && typeof close === 'number') {
      return close
    }
  }
  return 0
}

export function generateBalanceHistories(payload: VaultPayload, symbolToAssetType: Map<string, AssetType>): void {
  const allTxs = [...payload.transactions].sort((a, b) => a.date.localeCompare(b.date))

  const txByAccount = new Map<string, typeof allTxs>()
  for (const tx of allTxs) {
    const list = txByAccount.get(tx.accountId) ?? []
    list.push(tx)
    txByAccount.set(tx.accountId, list)
  }

  const startDate = new Date('2026-06-01')
  const endDate = new Date()

  // A typed account keeps the value the user typed: its balance does not come from transactions and prices.
  // Crypto accounts are valued by the crypto ledger, from coin prices.
  for (const account of accountsOf(payload).filter((a) => a.valuationMode !== ValuationMode.Typed && a.kind !== AssetKind.Crypto)) {
    const accountTxs = txByAccount.get(account.id) ?? []
    const history: BalancePoint[] = []

    let runningCash = 0
    const heldQty = new Map<string, number>()
    let txIndex = 0

    const cursor = new Date(startDate.getTime())
    while (cursor <= endDate) {
      const dateStr = cursor.toISOString().slice(0, 10)
      const dayOfWeek = cursor.getUTCDay()

      if (dayOfWeek !== 0 && dayOfWeek !== 6) {
        while (txIndex < accountTxs.length) {
          const tx = accountTxs[txIndex]!
          if (tx.date > dateStr) break
          runningCash += transactionCashDelta(tx)

          const symbol = tx.symbol?.toUpperCase() ?? ''
          const shares = sharesDelta(tx)
          if (symbol && shares !== 0) heldQty.set(symbol, (heldQty.get(symbol) ?? 0) + shares)

          txIndex++
        }

        let marketValue = 0
        for (const [symbol, qty] of heldQty) {
          if (qty <= 0) continue
          const close = getCloseForSymbol(symbol, dateStr, payload.priceHistory, symbolToAssetType)
          marketValue += qty * close
        }

        history.push({
          date: dateStr,
          balance: roundCurrency(runningCash + marketValue),
        })
      }

      cursor.setUTCDate(cursor.getUTCDate() + 1)
    }

    account.balanceHistory = history
    account.cashBalance = roundCurrency(runningCash)
    if (history.length > 0) {
      account.currentBalance = history[history.length - 1]!.balance
    }
  }
}

function updatePositionPrices(
  payload: VaultPayload,
  cashEqSymbols: Set<string>,
  quotes?: Record<string, { price: number; previousClose: number }>,
  skipAccountIds: ReadonlySet<string> = new Set(),
): void {
  const latestIdx = new Map<string, number>()
  for (let i = payload.positions.length - 1; i >= 0; i--) {
    const p = payload.positions[i]!
    if (skipAccountIds.has(p.accountId)) continue
    const key = `${p.accountId}::${p.symbol}`
    if (!latestIdx.has(key)) latestIdx.set(key, i)
  }

  const now = new Date().toISOString()

  for (const [, idx] of latestIdx) {
    const position = payload.positions[idx]!

    let currentPrice: number
    let previousClose: number
    let pricedOn = position.pricedOn

    if (cashEqSymbols.has(position.symbol)) {
      currentPrice = 1
      previousClose = 1
    } else {
      const quote = quotes?.[position.symbol]

      if (quote && quote.price > 0) {
        currentPrice = quote.price
        pricedOn = todayISO()
        if (quote.previousClose > 0) {
          previousClose = quote.previousClose
        } else {
          // Invalid/missing previousClose from Yahoo (0, NaN, negative):
          // fall back to price history so day G/L is 0 instead of market value.
          const prices = payload.priceHistory[position.symbol] ?? []
          if (prices.length > 1) {
            const prev = prices[prices.length - 2]
            previousClose = prev && typeof prev.close === 'number' && prev.close > 0 ? prev.close : currentPrice
          } else {
            previousClose = currentPrice
          }
        }
      } else {
        const prices = payload.priceHistory[position.symbol] ?? []
        // Only a close from the same day or later replaces the price and the day change that the Position has.
        if (position.pricedOn && !((prices.at(-1)?.date ?? '') >= position.pricedOn)) continue

        if (prices.length === 0) {
          currentPrice = position.currentPrice || position.avgCost || 0
          previousClose = currentPrice
        } else {
          const latest = prices[prices.length - 1]!
          const prev = prices.length > 1 ? prices[prices.length - 2] : undefined

          const price = typeof latest.close === 'number' ? latest.close : 0
          if (price > 0) {
            currentPrice = price
            pricedOn = latest.date
            previousClose = prev && typeof prev.close === 'number' && prev.close > 0 ? prev.close : currentPrice
          } else {
            currentPrice = position.currentPrice || position.avgCost || 0
            previousClose = currentPrice
          }
        }
      }
    }

    const marketValue = position.quantity * currentPrice
    const costBasis = positionCost(position)
    const unrealizedGainLoss = positionGain(position, currentPrice)
    const unrealizedGainLossPct = costBasis > 0 ? (unrealizedGainLoss / costBasis) * 100 : 0
    const dayGainLoss = (currentPrice - previousClose) * position.quantity
    const dayGainLossPct = previousClose > 0 ? ((currentPrice - previousClose) / previousClose) * 100 : 0

    position.currentPrice = roundCurrency(currentPrice)
    if (pricedOn) position.pricedOn = pricedOn
    position.marketValue = roundCurrency(marketValue)
    position.unrealizedGainLoss = roundCurrency(unrealizedGainLoss)
    position.unrealizedGainLossPct = roundCurrency(unrealizedGainLossPct)
    position.dayGainLoss = roundCurrency(dayGainLoss)
    position.dayGainLossPct = roundCurrency(dayGainLossPct)
    position.snapshotAt = now
  }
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

function roundCurrency(value: number): number {
  // Adding 0 turns a rounded -0 into 0, so a balance that nets to nothing does not show as "-$0.00".
  return Math.round(value * 100) / 100 + 0
}
