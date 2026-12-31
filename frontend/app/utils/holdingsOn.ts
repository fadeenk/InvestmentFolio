import { AssetKind, AssetType, CostBasisMethod, ValuationMode } from '@/types/enums'
import type { Asset, Position, Transaction, VaultPayload } from '@/types/vault'
import { cryptoAccountIds } from '@/utils/accounts'
import type { AllocationInput } from '@/utils/allocation'
import { isAccountAsset } from '@/utils/assetKinds'
import { cashMovements, createCashReader } from '@/utils/cashReadings'
import { localDate } from '@/utils/netWorth'
import { currentPositions } from '@/utils/stockBalances'
import { cashEquivalentSymbols, sharesDelta } from '@/utils/stockLedger'

const EPS = 5e-7

interface Holding {
  accountId: string
  symbol: string
  assetType: AssetType
  quantity: number
}

function heldShares(records: readonly Transaction[], cashEquivalents: ReadonlySet<string>): Holding[] {
  const holdings = new Map<string, Holding>()
  for (const tx of records) {
    const shares = tx.symbol ? sharesDelta(tx) : 0
    if (shares === 0) continue
    const symbol = tx.symbol.toUpperCase()
    const key = `${tx.accountId}::${symbol}`
    const holding = holdings.get(key) ?? { accountId: tx.accountId, symbol, assetType: tx.assetType, quantity: 0 }
    holding.quantity += shares
    holding.assetType = cashEquivalents.has(symbol) ? AssetType.CashEquivalent : tx.assetType
    holdings.set(key, holding)
  }
  return [...holdings.values()].filter(({ quantity }) => quantity > EPS)
}

function positionsOn(payload: VaultPayload, date: string, today: string): Position[] {
  const cryptoIds = cryptoAccountIds(payload)
  const records = payload.transactions.filter((tx) => !cryptoIds.has(tx.accountId) && localDate(tx.date, today) <= date)
  const cashEquivalents = cashEquivalentSymbols(records)
  const savedPrices = new Map(currentPositions(payload).map((position) => [position.symbol.toUpperCase(), position.currentPrice]))

  const priceOn = (symbol: string): number => {
    if (cashEquivalents.has(symbol)) return 1
    const closes = payload.priceHistory[symbol] ?? []
    if (closes.length === 0) return savedPrices.get(symbol) ?? 0
    return closes.findLast((point) => point.date <= date)?.close ?? 0
  }

  return heldShares(records, cashEquivalents).map(({ accountId, symbol, assetType, quantity }) => {
    const price = priceOn(symbol)
    return {
      id: `pos-${accountId}-${symbol}`,
      accountId,
      symbol,
      assetType,
      quantity,
      avgCost: 0,
      currentPrice: price,
      pricedOn: date,
      marketValue: quantity * price,
      unrealizedGainLoss: 0,
      unrealizedGainLossPct: 0,
      dayGainLoss: 0,
      dayGainLossPct: 0,
      costBasisMethod: CostBasisMethod.FIFO,
      snapshotAt: date,
    }
  })
}

function withCashOn(asset: Asset, payload: VaultPayload, date: string, today: string): Asset {
  if (!isAccountAsset(asset) || asset.kind !== AssetKind.Crypto || asset.valuationMode !== ValuationMode.Calculated) return asset
  return { ...asset, cashBalance: createCashReader(asset.cashReadings, cashMovements(asset, payload.transactions, today))(date) }
}

export function holdingsOn(payload: VaultPayload, date: string, today: string): Pick<AllocationInput, 'assets' | 'positions'> {
  if (date >= today) return { assets: payload.assets, positions: payload.positions }
  return {
    assets: payload.assets.map((asset) => withCashOn(asset, payload, date, today)),
    positions: positionsOn(payload, date, today),
  }
}
