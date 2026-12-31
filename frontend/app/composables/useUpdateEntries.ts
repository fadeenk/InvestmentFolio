import { computed, toRaw } from 'vue'
import type { Ref } from 'vue'
import { useNetWorthStore } from '~/stores/netWorth.store'
import type { BalanceEntry } from '~/stores/netWorth.store'
import { useVaultStore } from '~/stores/vault.store'
import { accountsOf } from '~/utils/accounts'
import { isBelowTotalKind } from '~/utils/assetKinds'
import { calculatedCash, cashImpact } from '~/utils/cashUpdate'
import type { CashChange } from '~/utils/cashUpdate'
import { formatCurrency } from '~/utils/format'
import { todayISO } from '~/utils/netWorth'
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

export function useUpdateEntries(rows: Ref<readonly UpdateRow[]>, inputs: Ref<Record<string, string>>, date: Ref<string>, cleared: Ref<ReadonlySet<string>>) {
  const vault = useVaultStore()
  const store = useNetWorthStore()

  const parsed = computed<ParsedRow[]>(() =>
    rows.value.map((row) => {
      const text = (inputs.value[row.key] ?? '').trim()
      const result = parseValueInput(text, row.lastValue, row.type === 'debt' ? 'debt' : 'asset')
      return { row, text, result }
    }),
  )

  const entries = computed<BalanceEntry[]>(() =>
    parsed.value.flatMap(({ row, result }) => (row.type !== 'cash' && result.status === 'ok' ? [{ itemId: row.id, value: result.value }] : [])),
  )
  const cashChanges = computed<CashChange[]>(() =>
    parsed.value.flatMap(({ row, result }): CashChange[] => {
      if (row.type !== 'cash') return []
      if (result.status === 'ok') return [{ accountId: row.id, amount: result.value }]
      return result.status === 'blank' && row.cash?.canClear && cleared.value.has(row.key) ? [{ accountId: row.id, amount: null }] : []
    }),
  )
  const clearedCount = computed(() => cashChanges.value.filter(({ amount }) => amount === null).length)
  const invalidCount = computed(() => parsed.value.filter((p) => p.result.status === 'error').length)
  const typedCount = computed(() => parsed.value.filter((p) => p.result.status !== 'blank').length)

  const rawPayload = computed(() => {
    void vault.revision
    return { payload: toRaw(vault.payload) }
  })

  const change = computed(() => {
    const p = rawPayload.value.payload
    if (!p) return 0
    const shares = new Map<string, { sharePct: number; belowTotal: boolean }>()
    for (const a of p.assets) shares.set(a.id, { sharePct: a.sharePct, belowTotal: isBelowTotalKind(a.kind) })
    for (const d of p.debts) shares.set(d.id, { sharePct: d.sharePct, belowTotal: false })
    const typed: TypedChange[] = parsed.value.flatMap(({ row, result }) => {
      const share = shares.get(row.id)
      if (row.type === 'cash' || result.status !== 'ok' || !share) return []
      return [{ type: row.type, lastValue: row.lastValue, lastDate: row.lastDate, value: result.value, ...share }]
    })
    const accounts = new Map(accountsOf(p).map((account) => [account.id, account]))
    const cash = cashChanges.value.flatMap((cashChange) => {
      const account = accounts.get(cashChange.accountId)
      return account ? [cashImpact(account, p, cashChange, date.value, todayISO())] : []
    })
    return netWorthChange([...typed, ...cash], date.value)
  })

  const byKey = computed(() => new Map(parsed.value.map((p) => [p.row.key, p.result])))

  function errorFor(key: string): string | null {
    const result = byKey.value.get(key)
    return result?.status === 'error' ? result.reason : null
  }

  function valueFor(key: string): number | null {
    const result = byKey.value.get(key)
    return result?.status === 'ok' ? result.value : null
  }

  function clearedCash(accountId: string): number | null {
    const p = rawPayload.value.payload
    const account = p && accountsOf(p).find(({ id }) => id === accountId)
    return account ? calculatedCash(account, p, todayISO()) : null
  }

  function hintFor(key: string): string | null {
    const cashRow = rows.value.find((row) => row.key === key && row.type === 'cash')
    if (cashRow && cashChanges.value.some(({ accountId, amount }) => accountId === cashRow.id && amount === null)) {
      return `= ${formatCurrency(clearedCash(cashRow.id) ?? 0)}`
    }
    const result = byKey.value.get(key)
    return result?.status === 'ok' && result.derived ? `= ${formatCurrency(result.value)}` : null
  }

  return {
    parsed,
    errorFor,
    hintFor,
    valueFor,
    entries,
    cashChanges,
    clearedCount,
    invalidCount,
    typedCount,
    change,
    netWorthNow: computed(() => store.netWorth),
  }
}
