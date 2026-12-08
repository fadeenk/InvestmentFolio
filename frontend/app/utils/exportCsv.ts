// ─────────────────────────────────────────────────────────────────────────────
// utils/exportCsv.ts
//
// CSV export of the net-worth items and the Valuations (spec section 15.5).
// The files hold no account number and no exchange key. A text cell that a
// spreadsheet could read as a formula gets a leading apostrophe.
// ─────────────────────────────────────────────────────────────────────────────

import type { AfterTaxResult } from '@/utils/afterTax'
import { ASSET_KIND_LABELS } from '@/utils/assetKinds'
import type { NetWorthInput, NetWorthSnapshot } from '@/utils/netWorth'

export type CsvCell = string | number | boolean | null

/** Text that starts with one of these characters can run as a formula in a spreadsheet. */
const FORMULA_START = /^[=+\-@\t\r]/

function formatCell(value: CsvCell): string {
  if (value === null) return ''
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  const text = FORMULA_START.test(value.trimStart()) || FORMULA_START.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** Rows to CSV text with CRLF line ends and a final line end. */
export function toCsv(rows: readonly (readonly CsvCell[])[]): string {
  return rows.map((row) => row.map(formatCell).join(',')).join('\r\n') + '\r\n'
}

const ITEM_HEADER = [
  'Type',
  'Kind',
  'Name',
  'Owner',
  'Share %',
  'Investable',
  'In total',
  'Market value',
  'Counted value',
  'After-tax counted value',
  'Value date',
  'Closed on',
  'Interest rate %',
  'Notes',
]

/** One row for each Asset and Debt. Counted value is the market value × Share. After-tax value is for open Assets only. */
export function buildItemsCsv(snapshot: NetWorthSnapshot, afterTax: AfterTaxResult | null): string {
  const afterTaxById = new Map((afterTax?.rows ?? []).map((r) => [r.assetId, r.afterTax]))
  const rows: CsvCell[][] = [ITEM_HEADER]
  for (const line of snapshot.assets) {
    const { asset } = line
    rows.push([
      'Asset',
      ASSET_KIND_LABELS[asset.kind],
      asset.displayName,
      line.ownerName,
      asset.sharePct,
      asset.investable,
      !line.belowTotal && !line.isClosed,
      line.value,
      line.counted,
      afterTaxById.get(asset.id) ?? null,
      line.asOf,
      asset.closedOn,
      null,
      asset.notes,
    ])
  }
  for (const line of snapshot.debts) {
    const { debt } = line
    rows.push([
      'Debt',
      'Debt',
      debt.displayName,
      line.ownerName,
      debt.sharePct,
      false,
      !line.isClosed,
      line.value,
      line.counted,
      null,
      line.asOf,
      debt.closedOn,
      debt.interestRatePct,
      debt.notes,
    ])
  }
  return toCsv(rows)
}

/** One row for each Valuation, oldest first. */
export function buildValuationsCsv(input: Pick<NetWorthInput, 'assets' | 'debts' | 'valuations'>): string {
  const items = new Map<string, { type: string; kind: string; name: string }>()
  for (const a of input.assets) items.set(a.id, { type: 'Asset', kind: ASSET_KIND_LABELS[a.kind], name: a.displayName })
  for (const d of input.debts) items.set(d.id, { type: 'Debt', kind: 'Debt', name: d.displayName })

  const rows: CsvCell[][] = [['Date', 'Type', 'Kind', 'Name', 'Value', 'Note']]
  const sorted = [...input.valuations].sort((a, b) => a.date.localeCompare(b.date))
  for (const v of sorted) {
    const item = items.get(v.itemId)
    if (!item) continue
    rows.push([v.date, item.type, item.kind, item.name, v.value, v.note ?? ''])
  }
  return toCsv(rows)
}
