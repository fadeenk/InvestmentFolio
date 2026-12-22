import type { Position } from '@/types/vault'

type CostFields = Pick<Position, 'quantity' | 'avgCost' | 'costBasis' | 'costMissingQuantity'>

/** Total cost of the shares whose cost is known. */
export function positionCost(position: CostFields): number {
  return position.costBasis ?? position.avgCost * position.quantity
}

/** Gain at `price` of the shares whose cost is known. Shares with a missing cost have no gain. */
export function positionGain(position: CostFields, price: number): number {
  return (position.quantity - (position.costMissingQuantity ?? 0)) * price - positionCost(position)
}
