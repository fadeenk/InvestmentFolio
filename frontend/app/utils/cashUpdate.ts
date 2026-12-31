import { AssetKind, ValuationMode } from '@/types/enums'
import type { Account, VaultPayload } from '@/types/vault'
import { accountsOf } from '@/utils/accounts'
import { ASSET_KIND_LABELS, KIND_ORDER } from '@/utils/assetKinds'
import { cashMovements, cashReadingOn, createCashReader, hasCashReadings, readingsOf, withCashReading } from '@/utils/cashReadings'
import { recalculateCryptoRecords } from '@/utils/ledger'
import { daysBetween } from '@/utils/netWorth'
import type { UpdateRow } from '@/utils/netWorth'
import { generateBalanceHistories } from '@/utils/stockBalances'
import type { TypedChange } from '@/utils/updateImpact'
import { workingCopy } from '@/utils/workingCopy'

export interface CashChange {
  accountId: string
  amount: number | null
}

export interface CashUpdate {
  date: string
  changes: readonly CashChange[]
}

export type CashResult = Pick<VaultPayload, 'assets' | 'positions' | 'taxLots' | 'closedLots' | 'dividends'>

type CashData = Pick<VaultPayload, 'transactions' | 'positions'>

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export function cashAccountOf(p: Pick<VaultPayload, 'assets'>, accountId: string): Account {
  const asset = p.assets.find(({ id }) => id === accountId)
  if (!asset || !hasCashReadings(asset)) throw new Error('This account does not take a cash amount.')
  return asset
}

function clearCash(account: Account): void {
  const first = account.cashReadings?.[0]
  if (!first) return
  delete account.cashReadings
  account.cashBalance = 0
  account.currentBalance = 0
  account.lastUpdatedAt = new Date().toISOString()
  account.balanceHistory = [...(account.balanceHistory ?? []).filter(({ date }) => date < first.date), { date: first.date, balance: 0 }]
}

export function applyCashUpdate(p: VaultPayload, { date, changes }: CashUpdate): void {
  for (const { accountId, amount } of changes) {
    const account = cashAccountOf(p, accountId)
    if (amount === null) clearCash(account)
    else account.cashReadings = withCashReading(account.cashReadings, { date, amount })
  }
}

export function calculateCash(p: VaultPayload, today: string): void {
  recalculateCryptoRecords(p, today)
  generateBalanceHistories(p, today)
}

export function calculateCashUpdate(current: VaultPayload, update: CashUpdate, today: string): CashResult {
  const p = workingCopy(current)
  applyCashUpdate(p, update)
  calculateCash(p, today)
  const { assets, positions, taxLots, closedLots, dividends } = p
  return { assets, positions, taxLots, closedLots, dividends }
}

function cashSource(account: Account, data: CashData, today: string): NonNullable<UpdateRow['cash']>['source'] {
  if (cashReadingOn(account, today)) return 'reading'
  if (hasOpeningBalance(account, data, today)) return account.currentBalance === 0 ? 'none' : 'opening'
  return cashMovements(account, data.transactions, today).length > 0 ? 'records' : 'none'
}

function hasOpeningBalance(account: Account, data: CashData, today: string): boolean {
  const isOfAccount = ({ accountId }: { accountId: string }): boolean => accountId === account.id
  return !cashReadingOn({ cashReadings: readingsOf(account) }, today) && !data.transactions.some(isOfAccount) && !data.positions.some(isOfAccount)
}

export function buildCashRows(p: Pick<VaultPayload, 'assets' | 'owners' | 'transactions' | 'positions' | 'exchangeConnections'>, today: string): UpdateRow[] {
  const syncedIds = new Set(p.exchangeConnections.flatMap(({ provider, accountId }) => (provider === 'coinbase' ? [accountId] : [])))
  const ownerNames = new Map(p.owners.map(({ id, name }) => [id, name]))
  return accountsOf(p)
    .filter((account) => account.valuationMode === ValuationMode.Calculated && account.closedOn === null && hasCashReadings(account))
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.displayName.localeCompare(b.displayName))
    .map((account) => {
      const reading = cashReadingOn(account, today)
      const source = cashSource(account, p, today)
      return {
        key: `cash:${account.id}`,
        type: 'cash',
        id: account.id,
        name: account.displayName,
        kindLabel: ASSET_KIND_LABELS[account.kind],
        ownerName: ownerNames.get(account.ownerId) ?? 'Unknown',
        lastValue: source === 'opening' ? account.currentBalance : account.cashBalance,
        lastDate: reading?.date ?? null,
        ageDays: reading ? Math.max(0, daysBetween(reading.date, today)) : null,
        cash: { source, canClear: (account.cashReadings?.length ?? 0) > 0, isSynced: account.kind === AssetKind.Crypto && syncedIds.has(account.id) },
      }
    })
}

export function calculatedCash(account: Account, data: CashData, today: string): number {
  return createCashReader(undefined, cashMovements(account, data.transactions, today))(today)
}

export function cashImpact(account: Account, data: CashData, { amount }: Pick<CashChange, 'amount'>, date: string, today: string): TypedChange {
  const isDated = ISO_DATE.test(date) && date <= today
  const movements = cashMovements(account, data.transactions, today)
  const before = hasOpeningBalance(account, data, today) ? account.currentBalance : createCashReader(account.cashReadings, movements)(today)
  const after =
    amount === null
      ? createCashReader(undefined, movements)(today)
      : isDated
        ? createCashReader(withCashReading(account.cashReadings, { date, amount }), movements)(today)
        : before
  return {
    type: 'asset',
    lastValue: account.currentBalance,
    lastDate: null,
    value: Math.round((account.currentBalance + after - before) * 100) / 100,
    sharePct: account.sharePct,
    belowTotal: false,
  }
}
