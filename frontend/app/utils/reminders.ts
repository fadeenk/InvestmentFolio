// ─────────────────────────────────────────────────────────────────────────────
// utils/reminders.ts
//
// Old-value reminders: property, vehicles, private investments and money lent
// out stay typed, so the app tells the user when the newest value is old
// (spec section 15.4). Pure functions.
// ─────────────────────────────────────────────────────────────────────────────

import { AssetKind, ValuationMode } from '@/types/enums'
import type { ReminderDays, ReminderKind } from '@/types/vault'
import { ASSET_KIND_LABELS } from '@/utils/assetKinds'
import { buildValuationIndex, daysBetween, latestValuation, todayISO } from '@/utils/netWorth'
import type { NetWorthInput } from '@/utils/netWorth'

export const REMINDER_KINDS: readonly ReminderKind[] = [AssetKind.Property, AssetKind.Vehicle, AssetKind.PrivateInvestment, AssetKind.LentOut]

export const DEFAULT_REMINDER_DAYS: ReminderDays = {
  [AssetKind.Property]: 90,
  [AssetKind.Vehicle]: 180,
  [AssetKind.PrivateInvestment]: 180,
  [AssetKind.LentOut]: 90,
}

export function isReminderKind(kind: AssetKind): kind is ReminderKind {
  return (REMINDER_KINDS as readonly AssetKind[]).includes(kind)
}

export interface Reminder {
  assetId: string
  name: string
  kindLabel: string
  /** The age (in days) after which the value counts as old. */
  limitDays: number
  /** Date of the newest value; null when the Asset has no value yet. */
  lastDate: string | null
  /** Days since the newest value; null when the Asset has no value yet. */
  ageDays: number | null
}

/** Open, typed Assets whose newest value is older than the limit of their kind (or that have no value). The oldest come first. */
export function buildReminders(input: Pick<NetWorthInput, 'assets' | 'valuations'>, reminderDays: ReminderDays, today: string = todayISO()): Reminder[] {
  const index = buildValuationIndex(input.valuations)
  const reminders: Reminder[] = []
  for (const asset of input.assets) {
    if (asset.closedOn !== null || asset.valuationMode !== ValuationMode.Typed || !isReminderKind(asset.kind)) continue
    const limitDays = reminderDays[asset.kind]
    if (!(limitDays > 0)) continue
    const latest = latestValuation(index, asset.id)
    const ageDays = latest ? Math.max(0, daysBetween(latest.date, today)) : null
    if (ageDays !== null && ageDays <= limitDays) continue
    reminders.push({
      assetId: asset.id,
      name: asset.displayName,
      kindLabel: ASSET_KIND_LABELS[asset.kind],
      limitDays,
      lastDate: latest ? latest.date : null,
      ageDays,
    })
  }
  return reminders.sort((a, b) => (b.ageDays ?? Number.POSITIVE_INFINITY) - (a.ageDays ?? Number.POSITIVE_INFINITY) || a.name.localeCompare(b.name))
}
