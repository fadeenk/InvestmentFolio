export interface NavItem {
  label: string
  icon: string
  to: string
  /** On a phone, in the bar itself. The other pages are in its "More" menu: a bar of 360 px holds 5 names. */
  isInBar: boolean
}

export const NAV_ITEMS: readonly NavItem[] = [
  { label: 'Net worth', icon: 'i-lucide-landmark', to: '/net-worth', isInBar: true },
  { label: 'Allocation', icon: 'i-lucide-pie-chart', to: '/allocation', isInBar: true },
  { label: 'Investments', icon: 'i-lucide-chart-line', to: '/dashboard', isInBar: true },
  { label: 'Positions', icon: 'i-lucide-bar-chart-3', to: '/positions', isInBar: false },
  { label: 'Transactions', icon: 'i-lucide-arrow-left-right', to: '/transactions', isInBar: false },
  { label: 'Income', icon: 'i-lucide-trending-up', to: '/income', isInBar: false },
  { label: 'Crypto', icon: 'i-lucide-bitcoin', to: '/crypto', isInBar: true },
  { label: 'Recap', icon: 'i-lucide-calendar-range', to: '/recap', isInBar: false },
  { label: 'Settings', icon: 'i-lucide-settings', to: '/settings', isInBar: false },
]

/** Also true for a page under `to`. */
export function isActiveRoute(path: string, to: string): boolean {
  return path === to || path.startsWith(`${to}/`)
}
