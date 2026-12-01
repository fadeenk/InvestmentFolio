import { defineStore } from 'pinia'
import { computed } from 'vue'
import { useVaultStore } from './vault.store'
import { AccountType, ValuationMode } from '@/types/enums'
import type { Asset, Debt, OtherAsset, Owner, VaultPayload } from '@/types/vault'
import { defaultInvestable, isAccountAsset, isBelowTotalKind } from '@/utils/assetKinds'
import { randomUUID } from '@/utils/crypto'
import { buildNetWorth, buildNetWorthSeries, buildUpdateRows, latestValuation, buildValuationIndex, todayISO } from '@/utils/netWorth'
import type { NetWorthInput, NetWorthPoint, NetWorthSnapshot, UpdateRow } from '@/utils/netWorth'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const DEBT_NEGATIVE_MESSAGE = 'A debt balance cannot be negative.'

const EMPTY_INPUT: NetWorthInput = { owners: [], assets: [], debts: [], valuations: [] }

export interface NewOtherAssetInput {
  kind: OtherAsset['kind']
  displayName: string
  ownerId?: string
  sharePct?: number
  investable?: boolean
  notes?: string
  /** First typed value, saved as a Valuation. */
  initialValue?: number
  initialDate?: string
}

export interface NewDebtInput {
  displayName: string
  ownerId?: string
  sharePct?: number
  linkedAssetId?: string | null
  notes?: string
  initialValue?: number
  initialDate?: string
}

export type AssetUpdates = Partial<Pick<Asset, 'displayName' | 'ownerId' | 'sharePct' | 'investable' | 'valuationMode' | 'notes'>>
export type DebtUpdates = Partial<Pick<Debt, 'displayName' | 'ownerId' | 'sharePct' | 'linkedAssetId' | 'notes'>>

export interface BalanceEntry {
  itemId: string
  value: number
}

function assertShare(sharePct: number): void {
  if (!Number.isFinite(sharePct) || sharePct < 0 || sharePct > 100) throw new Error('Share must be between 0 and 100.')
}

function assertDate(date: string): void {
  if (!ISO_DATE.test(date)) throw new Error('Date must look like YYYY-MM-DD.')
}

/** A Valuation describes a past or present value, so its date cannot be after today. */
function assertValuationDate(date: string): void {
  assertDate(date)
  if (date > todayISO()) throw new Error('A value cannot be dated in the future.')
}

function assertName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('Name is required.')
  return trimmed
}

function assertOwner(p: VaultPayload, ownerId: string): void {
  if (!p.owners.some((o) => o.id === ownerId)) throw new Error('Owner not found.')
}

/** Save one Valuation. A second value for the same item and date replaces the first. */
function upsertValuation(p: VaultPayload, itemId: string, date: string, value: number): void {
  const existing = p.valuations.find((v) => v.itemId === itemId && v.date === date)
  if (existing) existing.value = value
  else p.valuations.push({ id: randomUUID(), itemId, date, value })

  // A typed cash account also feeds the balance that Dashboard shows.
  const asset = p.assets.find((a) => a.id === itemId)
  if (asset && isAccountAsset(asset) && asset.type === AccountType.CASH && asset.valuationMode === ValuationMode.Typed) {
    const latest = latestValuation(buildValuationIndex(p.valuations), itemId)
    if (latest && latest.date === date) {
      asset.currentBalance = value
      asset.cashBalance = value
      asset.lastUpdatedAt = new Date().toISOString()
    }
  }
}

export const useNetWorthStore = defineStore('netWorth', () => {
  const vault = useVaultStore()

  const input = computed<NetWorthInput>(() => {
    const p = vault.payload
    return p ? { owners: p.owners, assets: p.assets, debts: p.debts, valuations: p.valuations } : EMPTY_INPUT
  })

  const owners = computed<Owner[]>(() => vault.payload?.owners ?? [])

  /** Everything as of today. */
  const snapshot = computed<NetWorthSnapshot>(() => buildNetWorth(input.value, todayISO()))
  const netWorth = computed(() => snapshot.value.netWorth)
  const investable = computed(() => snapshot.value.investable)

  const series = computed<NetWorthPoint[]>(() => buildNetWorthSeries(input.value, todayISO()))

  const updateRows = computed<UpdateRow[]>(() => buildUpdateRows(input.value, todayISO()))

  // ── Assets ─────────────────────────────────────────────────────────────────

  function addAsset(data: NewOtherAssetInput): string {
    const id = randomUUID()
    const displayName = assertName(data.displayName)
    if (data.sharePct !== undefined) assertShare(data.sharePct)
    if (data.initialDate !== undefined) assertValuationDate(data.initialDate)
    if (data.initialValue !== undefined && !Number.isFinite(data.initialValue)) throw new Error('Value must be a number.')

    vault.mutatePayload((p) => {
      const ownerId = data.ownerId ?? p.owners[0]?.id ?? ''
      assertOwner(p, ownerId)
      const asset: OtherAsset = {
        id,
        kind: data.kind,
        displayName,
        ownerId,
        sharePct: data.sharePct ?? 100,
        investable: isBelowTotalKind(data.kind) ? false : (data.investable ?? defaultInvestable(data.kind)),
        valuationMode: ValuationMode.Typed,
        currency: 'USD',
        closedOn: null,
        notes: data.notes ?? '',
      }
      p.assets.push(asset)
      if (data.initialValue !== undefined) upsertValuation(p, id, data.initialDate ?? todayISO(), data.initialValue)
    })
    return id
  }

  function updateAsset(id: string, input: AssetUpdates): void {
    const updates = input.displayName !== undefined ? { ...input, displayName: assertName(input.displayName) } : input
    if (updates.sharePct !== undefined) assertShare(updates.sharePct)
    vault.mutatePayload((p) => {
      const asset = p.assets.find((a) => a.id === id)
      if (!asset) throw new Error('Asset not found.')
      if (updates.ownerId !== undefined) assertOwner(p, updates.ownerId)
      const { valuationMode, investable: investableFlag, ...rest } = updates
      Object.assign(asset, rest)
      if (investableFlag !== undefined) asset.investable = isBelowTotalKind(asset.kind) ? false : investableFlag
      // Only account kinds can be calculated.
      if (valuationMode !== undefined && isAccountAsset(asset)) asset.valuationMode = valuationMode
    })
  }

  /** Close an Asset on a date (value 0 from then on), or reopen it with `null`. */
  function setAssetClosed(id: string, closedOn: string | null): void {
    if (closedOn !== null) assertDate(closedOn)
    vault.mutatePayload((p) => {
      const asset = p.assets.find((a) => a.id === id)
      if (!asset) throw new Error('Asset not found.')
      asset.closedOn = closedOn
    })
  }

  /** Delete an Asset that is not an account, with its Valuations. Linked Debts lose the link. */
  function removeAsset(id: string): void {
    vault.mutatePayload((p) => {
      const asset = p.assets.find((a) => a.id === id)
      if (!asset) throw new Error('Asset not found.')
      if (isAccountAsset(asset)) throw new Error('Investment, cash and crypto accounts hold transactions. Close the account instead.')
      p.assets = p.assets.filter((a) => a.id !== id)
      p.valuations = p.valuations.filter((v) => v.itemId !== id)
      for (const d of p.debts) if (d.linkedAssetId === id) d.linkedAssetId = null
    })
  }

  // ── Debts ──────────────────────────────────────────────────────────────────

  function addDebt(data: NewDebtInput): string {
    const id = randomUUID()
    const displayName = assertName(data.displayName)
    if (data.sharePct !== undefined) assertShare(data.sharePct)
    if (data.initialDate !== undefined) assertValuationDate(data.initialDate)
    if (data.initialValue !== undefined && !Number.isFinite(data.initialValue)) throw new Error('Value must be a number.')
    if (data.initialValue !== undefined && data.initialValue < 0) throw new Error(DEBT_NEGATIVE_MESSAGE)

    vault.mutatePayload((p) => {
      const ownerId = data.ownerId ?? p.owners[0]?.id ?? ''
      assertOwner(p, ownerId)
      const linkedAssetId = data.linkedAssetId ?? null
      if (linkedAssetId !== null && !p.assets.some((a) => a.id === linkedAssetId)) throw new Error('Linked asset not found.')
      p.debts.push({ id, displayName, ownerId, sharePct: data.sharePct ?? 100, linkedAssetId, closedOn: null, notes: data.notes ?? '' })
      if (data.initialValue !== undefined) upsertValuation(p, id, data.initialDate ?? todayISO(), data.initialValue)
    })
    return id
  }

  function updateDebt(id: string, input: DebtUpdates): void {
    const updates = input.displayName !== undefined ? { ...input, displayName: assertName(input.displayName) } : input
    if (updates.sharePct !== undefined) assertShare(updates.sharePct)
    vault.mutatePayload((p) => {
      const debt = p.debts.find((d) => d.id === id)
      if (!debt) throw new Error('Debt not found.')
      if (updates.ownerId !== undefined) assertOwner(p, updates.ownerId)
      if (updates.linkedAssetId && !p.assets.some((a) => a.id === updates.linkedAssetId)) throw new Error('Linked asset not found.')
      Object.assign(debt, updates)
      if (updates.linkedAssetId !== undefined && !updates.linkedAssetId) debt.linkedAssetId = null
    })
  }

  function setDebtClosed(id: string, closedOn: string | null): void {
    if (closedOn !== null) assertDate(closedOn)
    vault.mutatePayload((p) => {
      const debt = p.debts.find((d) => d.id === id)
      if (!debt) throw new Error('Debt not found.')
      debt.closedOn = closedOn
    })
  }

  function removeDebt(id: string): void {
    vault.mutatePayload((p) => {
      if (!p.debts.some((d) => d.id === id)) throw new Error('Debt not found.')
      p.debts = p.debts.filter((d) => d.id !== id)
      p.valuations = p.valuations.filter((v) => v.itemId !== id)
    })
  }

  // ── Valuations ─────────────────────────────────────────────────────────────

  /**
   * Save new values for several items in one pass, all dated `date`.
   * A second value for the same item and date replaces the first. Returns how many values were saved.
   */
  function saveBalances(date: string, entries: readonly BalanceEntry[]): number {
    assertValuationDate(date)
    for (const e of entries) {
      if (!Number.isFinite(e.value)) throw new Error('Every value must be a number.')
    }
    const p0 = vault.payload
    if (!p0) throw new Error('Vault is locked')
    const known = new Set([...p0.assets.map((a) => a.id), ...p0.debts.map((d) => d.id)])
    const debtIds = new Set(p0.debts.map((d) => d.id))
    for (const e of entries) {
      if (!known.has(e.itemId)) throw new Error('A value points at an item that does not exist.')
      if (debtIds.has(e.itemId) && e.value < 0) throw new Error(DEBT_NEGATIVE_MESSAGE)
    }
    if (entries.length === 0) return 0
    vault.mutatePayload((p) => {
      for (const e of entries) upsertValuation(p, e.itemId, date, e.value)
    })
    return entries.length
  }

  function removeValuation(id: string): void {
    vault.mutatePayload((p) => {
      p.valuations = p.valuations.filter((v) => v.id !== id)
    })
  }

  // ── Owners ─────────────────────────────────────────────────────────────────

  function addOwner(name: string): string {
    const trimmed = assertName(name)
    const id = randomUUID()
    vault.mutatePayload((p) => {
      if (p.owners.some((o) => o.name.toLowerCase() === trimmed.toLowerCase())) throw new Error('An owner with that name exists.')
      p.owners.push({ id, name: trimmed })
    })
    return id
  }

  function renameOwner(id: string, name: string): void {
    const trimmed = assertName(name)
    vault.mutatePayload((p) => {
      const owner = p.owners.find((o) => o.id === id)
      if (!owner) throw new Error('Owner not found.')
      if (p.owners.some((o) => o.id !== id && o.name.toLowerCase() === trimmed.toLowerCase())) throw new Error('An owner with that name exists.')
      owner.name = trimmed
    })
  }

  /** Delete an Owner that no Asset or Debt uses. The last Owner stays. */
  function removeOwner(id: string): void {
    vault.mutatePayload((p) => {
      if (!p.owners.some((o) => o.id === id)) throw new Error('Owner not found.')
      if (p.owners.length === 1) throw new Error('The file needs at least one owner.')
      if (p.assets.some((a) => a.ownerId === id) || p.debts.some((d) => d.ownerId === id)) throw new Error('An asset or debt still uses this owner.')
      p.owners = p.owners.filter((o) => o.id !== id)
    })
  }

  /** Items that use an Owner. */
  function ownerUsage(id: string): number {
    const p = vault.payload
    if (!p) return 0
    return p.assets.filter((a) => a.ownerId === id).length + p.debts.filter((d) => d.ownerId === id).length
  }

  return {
    owners,
    snapshot,
    netWorth,
    investable,
    series,
    updateRows,
    addAsset,
    updateAsset,
    setAssetClosed,
    removeAsset,
    addDebt,
    updateDebt,
    setDebtClosed,
    removeDebt,
    saveBalances,
    removeValuation,
    addOwner,
    renameOwner,
    removeOwner,
    ownerUsage,
  }
})
