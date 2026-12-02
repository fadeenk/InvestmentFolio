// ─────────────────────────────────────────────────────────────────────────────
// utils/metals.ts
//
// Value of a precious-metals Asset that has a weight. The weight, the unit and the
// purity give the pure troy ounces; Yahoo's daily close of gold (GC=F) or silver
// (SI=F), saved in priceHistory, gives the price of one ounce.
// ─────────────────────────────────────────────────────────────────────────────

import { Metal, WeightUnit } from '@/types/enums'
import type { Asset, MetalHolding, PricePoint } from '@/types/vault'
import { isAccountAsset } from '@/utils/assetKinds'

export const GRAMS_PER_TROY_OUNCE = 31.1034768

/** Yahoo symbols. Both are futures prices in USD per troy ounce. */
export const METAL_SYMBOLS: Record<Metal, string> = {
  [Metal.Gold]: 'GC=F',
  [Metal.Silver]: 'SI=F',
}

export const METAL_LABELS: Record<Metal, string> = {
  [Metal.Gold]: 'Gold',
  [Metal.Silver]: 'Silver',
}

export const WEIGHT_UNIT_LABELS: Record<WeightUnit, string> = {
  [WeightUnit.TroyOunce]: 'Troy ounces',
  [WeightUnit.Gram]: 'Grams',
}

type PriceHistory = Record<string, PricePoint[]>

/** The holding of a precious-metals Asset, or undefined. */
export function metalOf(asset: Asset): MetalHolding | undefined {
  return isAccountAsset(asset) ? undefined : asset.metal
}

/** Pure troy ounces: the weight in troy ounces × purity. */
export function pureTroyOunces(holding: MetalHolding): number {
  const ounces = holding.unit === WeightUnit.Gram ? holding.weight / GRAMS_PER_TROY_OUNCE : holding.weight
  return (ounces * holding.purityPct) / 100
}

/** The newest saved close on or before `date`, or null when there is none. */
export function metalCloseOn(priceHistory: PriceHistory | undefined, metal: Metal, date: string): { price: number; date: string } | null {
  const points = priceHistory?.[METAL_SYMBOLS[metal]]
  if (!points) return null
  let found: { price: number; date: string } | null = null
  for (const point of points) {
    if (typeof point.close !== 'number' || !(point.close > 0) || point.date > date) continue
    if (found === null || point.date >= found.date) found = { price: point.close, date: point.date }
  }
  return found
}

/** The date of the oldest saved close of a metal, or null when there is none. */
export function firstMetalCloseDate(priceHistory: PriceHistory | undefined, metal: Metal): string | null {
  const points = priceHistory?.[METAL_SYMBOLS[metal]] ?? []
  const dates = points.filter((p) => typeof p.close === 'number' && p.close > 0).map((p) => p.date)
  return dates.length === 0 ? null : dates.reduce((min, d) => (d < min ? d : min))
}

/** The value of a holding on a date, or null when no price is saved on or before it. */
export function metalValueOn(holding: MetalHolding, date: string, priceHistory: PriceHistory | undefined): { value: number; asOf: string } | null {
  const close = metalCloseOn(priceHistory, holding.metal, date)
  if (!close) return null
  return { value: Math.round(pureTroyOunces(holding) * close.price * 100) / 100, asOf: close.date }
}

/** The metals that the Assets hold. */
export function heldMetals(assets: readonly Asset[]): Metal[] {
  const metals = new Set<Metal>()
  for (const asset of assets) {
    const holding = metalOf(asset)
    if (holding && asset.closedOn === null) metals.add(holding.metal)
  }
  return [...metals]
}
