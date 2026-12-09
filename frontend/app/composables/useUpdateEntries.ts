import { computed } from 'vue'
import type { Ref } from 'vue'
import { useNetWorthStore } from '~/stores/netWorth.store'
import type { BalanceEntry } from '~/stores/netWorth.store'
import { useVaultStore } from '~/stores/vault.store'
import { isBelowTotalKind } from '~/utils/assetKinds'
import { formatCurrency } from '~/utils/format'
import type { UpdateRow } from '~/utils/netWorth'
import { parseValueInput } from '~/utils/valueInput'
import type { ParsedValue } from '~/utils/valueInput'
import { netWorthChange } from '~/utils/updateImpact'
import type { TypedChange } from '~/utils/updateImpact'

export interface ParsedRow {
  row: UpdateRow
  text: string
  result: ParsedValue
}

/**
 * Reads the typed text of the Update balances rows: a result per row, the values to save, and what they do to Net worth.
 * A text can be a plain number, a suffix (645k) or a change from the last value (+0.5%, -200).
 */
export function useUpdateEntries(rows: Ref<readonly UpdateRow[]>, inputs: Ref<Record<string, string>>, date: Ref<string>) {
  const vault = useVaultStore()
  const store = useNetWorthStore()

  const parsed = computed<ParsedRow[]>(() =>
    rows.value.map((row) => {
      const text = (inputs.value[row.key] ?? '').trim()
      const result = parseValueInput(text, row.lastValue, row.type)
      return { row, text, result }
    }),
  )

  const entries = computed<BalanceEntry[]>(() => parsed.value.flatMap((p) => (p.result.status === 'ok' ? [{ itemId: p.row.id, value: p.result.value }] : [])))
  const invalidCount = computed(() => parsed.value.filter((p) => p.result.status === 'error').length)
  /** Rows with text, valid or not. */
  const typedCount = computed(() => parsed.value.filter((p) => p.result.status !== 'blank').length)

  /** Net worth change if the valid values were saved now. */
  const change = computed(() => {
    const p = vault.payload
    if (!p) return 0
    const shares = new Map<string, { sharePct: number; belowTotal: boolean }>()
    for (const a of p.assets) shares.set(a.id, { sharePct: a.sharePct, belowTotal: isBelowTotalKind(a.kind) })
    for (const d of p.debts) shares.set(d.id, { sharePct: d.sharePct, belowTotal: false })
    const changes: TypedChange[] = parsed.value.flatMap(({ row, result }) => {
      const share = shares.get(row.id)
      if (result.status !== 'ok' || !share) return []
      return [{ type: row.type, lastValue: row.lastValue, lastDate: row.lastDate, value: result.value, ...share }]
    })
    return netWorthChange(changes, date.value)
  })

  const byKey = computed(() => new Map(parsed.value.map((p) => [p.row.key, p.result])))

  /** What is wrong with the text of a row, or null. */
  function errorFor(key: string): string | null {
    const result = byKey.value.get(key)
    return result?.status === 'error' ? result.reason : null
  }

  /** What a typed change comes to ("= $645,000"), or null when the text is a plain number. */
  function hintFor(key: string): string | null {
    const result = byKey.value.get(key)
    return result?.status === 'ok' && result.derived ? `= ${formatCurrency(result.value)}` : null
  }

  return { parsed, errorFor, hintFor, entries, invalidCount, typedCount, change, netWorthNow: computed(() => store.netWorth) }
}
