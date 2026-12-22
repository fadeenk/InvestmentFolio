// ─────────────────────────────────────────────────────────────────────────────
// utils/afterTax.ts
//
// The after-tax view: what each Asset is worth after tax and sale costs. The app
// saves only market values; this module turns them into an estimate with the
// rates of the file (see spec section 15.2). Pure functions.
// ─────────────────────────────────────────────────────────────────────────────

import { AssetKind, TaxTreatment } from '@/types/enums'
import type { AfterTaxSettings, Asset, Position, TaxLot, VaultPayload } from '@/types/vault'
import { taxTreatmentOf } from '@/utils/allocation'
import { ASSET_KIND_LABELS } from '@/utils/assetKinds'
import { isLongTerm as isLongTermCrypto } from '@/utils/cryptoLedger'
import { countedValue, daysBetween, todayISO } from '@/utils/netWorth'
import type { AssetLine, NetWorthSnapshot } from '@/utils/netWorth'

/** A stock lot is long term after 366 days (the stock ledger's rule). */
const STOCK_LONG_TERM_DAYS = 366

export type AfterTaxBasis = 'none' | 'gains' | 'cost-missing' | 'no-lots' | 'income' | 'sale-cost' | 'discount'

export const AFTER_TAX_BASIS_LABELS: Record<AfterTaxBasis, string> = {
  none: 'No tax',
  gains: 'Tax on unrealized gains',
  'cost-missing': 'Tax on known gains; cost missing for some shares',
  'no-lots': 'No tax lots',
  income: 'Income tax on the whole balance',
  'sale-cost': 'Sale costs',
  discount: 'Discount',
}

export type AfterTaxInput = Pick<VaultPayload, 'positions' | 'taxLots'>

export interface AfterTaxRow {
  assetId: string
  name: string
  kindLabel: string
  /** True for kinds shown under the total. They count in no total. */
  belowTotal: boolean
  investable: boolean
  /** Market value × Share. */
  counted: number
  /** Tax or cost × Share. Never negative, never above `counted`. */
  tax: number
  /** `counted` − `tax`. */
  afterTax: number
  basis: AfterTaxBasis
  basisLabel: string
}

export interface AfterTaxResult {
  rows: AfterTaxRow[]
  /** Market value of the counted Assets. */
  assetTotal: number
  afterTaxAssetTotal: number
  /** All tax and cost of the counted Assets. */
  totalTax: number
  debtTotal: number
  afterTaxNetWorth: number
  afterTaxInvestable: number
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function latestPrices(positions: readonly Position[]): Map<string, number> {
  const prices = new Map<string, number>()
  for (const p of positions) prices.set(`${p.accountId}::${p.symbol}`, p.currentPrice)
  return prices
}

/** Tax on the unrealized gain of the open lots of one Asset. A lot whose cost is missing has no gain to tax. */
function taxOnLots(
  asset: Asset,
  lots: readonly TaxLot[],
  prices: Map<string, number>,
  settings: AfterTaxSettings,
  today: string,
): { tax: number; basis: AfterTaxBasis } {
  let shortTerm = 0
  let longTerm = 0
  let basis: AfterTaxBasis = 'no-lots'
  for (const lot of lots) {
    if (lot.accountId !== asset.id || !lot.isOpen || !(lot.remainingQuantity > 0)) continue
    if (lot.costMissing) {
      basis = 'cost-missing'
      continue
    }
    if (basis === 'no-lots') basis = 'gains'
    const price = prices.get(`${lot.accountId}::${lot.symbol}`)
    const value = price === undefined ? lot.currentValue : lot.remainingQuantity * price
    const gain = value - lot.adjustedCostBasis
    const acquired = lot.acquiredDate.slice(0, 10)
    const isLong = asset.kind === AssetKind.Crypto ? isLongTermCrypto(acquired, today) : daysBetween(acquired, today) >= STOCK_LONG_TERM_DAYS
    if (isLong) longTerm += gain
    else shortTerm += gain
  }
  // A net loss of one term offsets a gain of the other. A net loss overall gives no refund.
  if (shortTerm < 0 && longTerm > 0) {
    longTerm = Math.max(0, longTerm + shortTerm)
    shortTerm = 0
  } else if (longTerm < 0 && shortTerm > 0) {
    shortTerm = Math.max(0, shortTerm + longTerm)
    longTerm = 0
  }
  const tax = (Math.max(0, shortTerm) * settings.shortTermRatePct + Math.max(0, longTerm) * settings.longTermRatePct) / 100
  return { tax, basis }
}

/** Tax or cost on the full market value of one Asset (before Share), and why. */
function costOf(
  line: AssetLine,
  input: AfterTaxInput,
  prices: Map<string, number>,
  settings: AfterTaxSettings,
  today: string,
): { tax: number; basis: AfterTaxBasis } {
  const { asset, value } = line
  switch (asset.kind) {
    case AssetKind.Property:
      return { tax: (value * settings.propertySaleCostPct) / 100, basis: 'sale-cost' }
    case AssetKind.PrivateInvestment: {
      const discount = asset.discountPct ?? 0
      return { tax: (value * discount) / 100, basis: discount > 0 ? 'discount' : 'none' }
    }
    case AssetKind.Investment:
    case AssetKind.Crypto: {
      const treatment = taxTreatmentOf(asset)
      if (treatment === TaxTreatment.TaxDeferred) return { tax: (value * settings.incomeRatePct) / 100, basis: 'income' }
      if (treatment !== TaxTreatment.Taxable) return { tax: 0, basis: 'none' }
      return taxOnLots(asset, input.taxLots, prices, settings, today)
    }
    default:
      return { tax: 0, basis: 'none' }
  }
}

/** The after-tax value of every open Asset in the snapshot, and the totals. */
export function buildAfterTax(snapshot: NetWorthSnapshot, input: AfterTaxInput, settings: AfterTaxSettings, today: string = todayISO()): AfterTaxResult {
  const prices = latestPrices(input.positions)
  const rows: AfterTaxRow[] = []
  let assetTotal = 0
  let afterTaxAssetTotal = 0
  let afterTaxInvestable = 0

  for (const line of snapshot.assets) {
    if (line.isClosed) continue
    const { tax: fullTax, basis } = costOf(line, input, prices, settings, today)
    const tax = Math.min(Math.max(0, line.counted), Math.max(0, countedValue(fullTax, line.asset.sharePct)))
    const afterTax = round2(line.counted - tax)
    rows.push({
      assetId: line.asset.id,
      name: line.asset.displayName,
      kindLabel: ASSET_KIND_LABELS[line.asset.kind],
      belowTotal: line.belowTotal,
      investable: line.asset.investable,
      counted: line.counted,
      tax: round2(tax),
      afterTax,
      basis,
      basisLabel: AFTER_TAX_BASIS_LABELS[basis],
    })
    if (line.belowTotal) continue
    assetTotal += line.counted
    afterTaxAssetTotal += afterTax
    if (line.asset.investable) afterTaxInvestable += afterTax
  }

  return {
    rows,
    assetTotal: round2(assetTotal),
    afterTaxAssetTotal: round2(afterTaxAssetTotal),
    totalTax: round2(assetTotal - afterTaxAssetTotal),
    debtTotal: snapshot.debtTotal,
    afterTaxNetWorth: round2(afterTaxAssetTotal - snapshot.debtTotal),
    afterTaxInvestable: round2(afterTaxInvestable),
  }
}
