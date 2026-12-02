export function formatCurrency(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  }).format(value)
}

/** A coin quantity: up to 8 decimals, so a network fee or a small balance does not show as 0. */
export function formatQuantity(value: number): string {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 8,
  }).format(value)
}

export function formatPercent(value: number): string {
  return `${value.toFixed(2)}%`
}

export function signClass(value: number): string {
  if (value > 0) return 'text-[var(--color-accent-text)]'
  if (value < 0) return 'text-[var(--color-signal-red)]'
  return 'text-(--ui-text-muted)'
}
