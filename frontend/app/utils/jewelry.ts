// ─────────────────────────────────────────────────────────────────────────────
// utils/jewelry.ts
//
// The Jewelry section of the Net worth page (spec section 17.4, ADR 0003).
// Jewelry is a precious-metals Asset with its investable flag off. Each row
// adds the purchase, the sale and the net to the value the snapshot gives.
// ─────────────────────────────────────────────────────────────────────────────

import { AssetKind, Metal, WeightUnit } from '@/types/enums'
import type { Asset, PricePoint } from '@/types/vault'
import { isAccountAsset } from '@/utils/assetKinds'
import { GRAMS_PER_TROY_OUNCE, metalCloseOn, metalOf } from '@/utils/metals'
import { countedValue } from '@/utils/netWorth'
import type { AssetLine } from '@/utils/netWorth'

export function isJewelry(asset: Asset): boolean {
  return asset.kind === AssetKind.PreciousMetals && !asset.investable
}

export interface JewelryRow {
  line: AssetLine
  metal: Metal | null
  /** Percent of pure metal; null when the item has no weight. */
  purityPct: number | null
  /** Weight in grams; null when the item has no weight. */
  grams: number | null
  purchasedOn: string | null
  cost: number | null
  /** Cost ÷ grams; null without a cost or a weight. */
  costPerGram: number | null
  isSold: boolean
  soldOn: string | null
  soldPrice: number | null
  /** Sold price (or today's value of an item still held) minus cost; null without a cost, or for a sold item with no sold price. */
  net: number | null
}

export interface JewelrySection {
  /** Items still held first, then sold ones; by name in each part. */
  rows: JewelryRow[]
  /** Counted value (value × Share) of the items still held. */
  heldCounted: number
  /** Counted cost (cost × Share) of the items still held; an item with no cost adds 0 here but its value to heldCounted. */
  heldCost: number
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/** The Jewelry rows of a snapshot. Sold items are the closed ones; `closedOn` is the sale date. */
export function buildJewelry(lines: readonly AssetLine[]): JewelrySection {
  const rows: JewelryRow[] = []
  for (const line of lines) {
    const { asset } = line
    if (!isJewelry(asset) || isAccountAsset(asset)) continue
    const holding = metalOf(asset)
    const grams = holding ? (holding.unit === WeightUnit.Gram ? holding.weight : holding.weight * GRAMS_PER_TROY_OUNCE) : null
    const cost = asset.purchaseCost ?? null
    const soldPrice = line.isClosed ? (asset.soldPrice ?? null) : null
    const endValue = line.isClosed ? soldPrice : line.value
    rows.push({
      line,
      metal: holding?.metal ?? null,
      purityPct: holding?.purityPct ?? null,
      grams: grams === null ? null : round2(grams),
      purchasedOn: asset.purchasedOn ?? null,
      cost,
      costPerGram: cost !== null && grams ? round2(cost / grams) : null,
      isSold: line.isClosed,
      soldOn: line.isClosed ? asset.closedOn : null,
      soldPrice,
      net: cost !== null && endValue !== null ? round2(endValue - cost) : null,
    })
  }
  rows.sort((a, b) => Number(a.isSold) - Number(b.isSold) || a.line.asset.displayName.localeCompare(b.line.asset.displayName))
  const held = rows.filter((r) => !r.isSold)
  return {
    rows,
    heldCounted: round2(held.reduce((s, r) => s + r.line.counted, 0)),
    heldCost: round2(held.reduce((s, r) => s + countedValue(r.cost ?? 0, r.line.asset.sharePct), 0)),
  }
}

/** Karat of a purity, when the purity is a whole karat (87.5% is 21K); otherwise null. */
export function karatOf(purityPct: number): number | null {
  const karat = (purityPct * 24) / 100
  return Math.abs(karat - Math.round(karat)) < 0.05 ? Math.round(karat) : null
}

/** The newest saved gold price per gram of pure (24K) and 21K gold, or null when no gold price is saved. */
export function goldPricePerGram(priceHistory: Record<string, PricePoint[]> | undefined): { k24: number; k21: number; asOf: string } | null {
  const close = metalCloseOn(priceHistory, Metal.Gold, '9999-12-31')
  if (!close) return null
  const k24 = close.price / GRAMS_PER_TROY_OUNCE
  return { k24: round2(k24), k21: round2((k24 * 21) / 24), asOf: close.date }
}
