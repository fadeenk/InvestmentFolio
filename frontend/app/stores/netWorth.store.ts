import { defineStore } from 'pinia'
import { computed, toRaw } from 'vue'
import { useVaultStore } from './vault.store'
import { AccountType, AssetKind, Metal, ValuationMode, WeightUnit } from '@/types/enums'
import type { AfterTaxSettings, Asset, Debt, MetalHolding, OtherAsset, Owner, ReminderDays, ReminderKind, VaultPayload } from '@/types/vault'
import { buildAfterTax } from '@/utils/afterTax'
import type { AfterTaxResult } from '@/utils/afterTax'
import { ASSET_KIND_LABELS, defaultInvestable, isAccountAsset, isBelowTotalKind } from '@/utils/assetKinds'
import { buildCashRows, calculateCashUpdate, cashAccountOf } from '@/utils/cashUpdate'
import type { CashChange } from '@/utils/cashUpdate'
import { randomUUID } from '@/utils/crypto'
import { buildNetWorth, buildNetWorthSeries, buildUpdateRows, latestValuation, buildValuationIndex, todayISO } from '@/utils/netWorth'
import type { NetWorthInput, NetWorthPoint, NetWorthSnapshot, UpdateRow } from '@/utils/netWorth'
import { REMINDER_KINDS, buildReminders } from '@/utils/reminders'
import type { Reminder } from '@/utils/reminders'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const DEBT_NEGATIVE_MESSAGE = 'A debt balance cannot be negative.'

const EMPTY_INPUT: NetWorthInput = { owners: [], assets: [], debts: [], valuations: [] }

/** Precious metals only: when the item was bought, what it cost and what it sold for. `null` clears a field. */
export interface PurchaseDetails {
  purchasedOn?: string | null
  purchaseCost?: number | null
  soldPrice?: number | null
}

const PURCHASE_KEYS = ['purchasedOn', 'purchaseCost', 'soldPrice'] as const

function hasPurchaseDetails(details: PurchaseDetails): boolean {
  return PURCHASE_KEYS.some((key) => details[key] !== undefined && details[key] !== null)
}

function assertPurchaseDetails(details: PurchaseDetails): void {
  if (details.purchasedOn !== undefined && details.purchasedOn !== null) {
    if (!ISO_DATE.test(details.purchasedOn)) throw new Error('Purchase date must look like YYYY-MM-DD.')
    if (details.purchasedOn > todayISO()) throw new Error('A purchase date cannot be in the future.')
  }
  for (const [value, label] of [
    [details.purchaseCost, 'Cost'],
    [details.soldPrice, 'Sold price'],
  ] as const) {
    if (value !== undefined && value !== null && (!Number.isFinite(value) || value < 0)) throw new Error(`${label} must be a number of 0 or more.`)
  }
}

function applyPurchaseDetails(asset: OtherAsset, details: PurchaseDetails): void {
  if (details.purchasedOn === null) delete asset.purchasedOn
  else if (details.purchasedOn !== undefined) asset.purchasedOn = details.purchasedOn
  if (details.purchaseCost === null) delete asset.purchaseCost
  else if (details.purchaseCost !== undefined) asset.purchaseCost = details.purchaseCost
  if (details.soldPrice === null) delete asset.soldPrice
  else if (details.soldPrice !== undefined) asset.soldPrice = details.soldPrice
}

export interface NewOtherAssetInput extends PurchaseDetails {
  kind: OtherAsset['kind']
  displayName: string
  ownerId?: string
  sharePct?: number
  investable?: boolean
  notes?: string
  /** First typed value, saved as a Valuation. */
  initialValue?: number
  initialDate?: string
  /** Precious metals only: a weight makes the Asset calculated. */
  metal?: MetalHolding
  /** Private investments only: the after-tax discount (0 to 100). */
  discountPct?: number
}

export interface NewDebtInput {
  displayName: string
  ownerId?: string
  sharePct?: number
  linkedAssetId?: string | null
  /** Yearly interest rate in percent (0 to 100); null or left out means not set. */
  interestRatePct?: number | null
  notes?: string
  initialValue?: number
  initialDate?: string
}

export type AssetUpdates = Partial<Pick<Asset, 'displayName' | 'ownerId' | 'sharePct' | 'investable' | 'valuationMode' | 'notes'>> &
  PurchaseDetails & {
    /** Precious metals only. A holding makes the Asset calculated; `null` removes it and the Asset is typed again. */
    metal?: MetalHolding | null
    /** Private investments only (0 to 100). */
    discountPct?: number
  }
export type DebtUpdates = Partial<Pick<Debt, 'displayName' | 'ownerId' | 'sharePct' | 'linkedAssetId' | 'interestRatePct' | 'notes'>>

export interface BalanceEntry {
  itemId: string
  value: number
}

function stripUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>
}

function assertShare(sharePct: number): void {
  if (!Number.isFinite(sharePct) || sharePct < 0 || sharePct > 100) throw new Error('Share must be between 0 and 100.')
}

const RATE_LABELS: Record<keyof AfterTaxSettings, string> = {
  longTermRatePct: 'The long-term rate',
  shortTermRatePct: 'The short-term rate',
  incomeRatePct: 'The income tax rate',
  propertySaleCostPct: 'The property sale cost',
}

const METALS: readonly string[] = Object.values(Metal)
const UNITS: readonly string[] = Object.values(WeightUnit)

function assertPercent(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error(`${label} must be between 0 and 100.`)
}

function assertMetalHolding(holding: MetalHolding): void {
  if (!METALS.includes(holding.metal)) throw new Error('Choose gold or silver.')
  if (!UNITS.includes(holding.unit)) throw new Error('Choose troy ounces or grams.')
  if (!Number.isFinite(holding.weight) || !(holding.weight > 0)) throw new Error('Weight must be above 0.')
  if (!Number.isFinite(holding.purityPct) || !(holding.purityPct > 0) || holding.purityPct > 100) throw new Error('Purity must be above 0 and at most 100.')
}

function assertInterestRate(rate: number | null | undefined): void {
  if (rate !== null && rate !== undefined) assertPercent(rate, 'Interest rate')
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
    return p ? { owners: p.owners, assets: p.assets, debts: p.debts, valuations: p.valuations, priceHistory: p.priceHistory } : EMPTY_INPUT
  })

  const owners = computed<Owner[]>(() => vault.payload?.owners ?? [])

  /** Everything as of today. */
  const snapshot = computed<NetWorthSnapshot>(() => buildNetWorth(input.value, todayISO()))
  const netWorth = computed(() => snapshot.value.netWorth)
  const investable = computed(() => snapshot.value.investable)

  const series = computed<NetWorthPoint[]>(() => buildNetWorthSeries(input.value, todayISO()))

  const updateRows = computed<UpdateRow[]>(() => buildUpdateRows(input.value, todayISO()))

  const cashRows = computed<UpdateRow[]>(() => {
    void vault.revision
    return vault.payload ? buildCashRows(toRaw(vault.payload), todayISO()) : []
  })

  const afterTaxSettings = computed<AfterTaxSettings | null>(() => vault.payload?.afterTaxSettings ?? null)
  const reminderDays = computed<ReminderDays | null>(() => vault.payload?.reminderDays ?? null)

  /** Every open Asset after tax and sale costs, and the after-tax totals. */
  const afterTax = computed<AfterTaxResult | null>(() => {
    const p = vault.payload
    if (!p) return null
    return buildAfterTax(snapshot.value, p, p.afterTaxSettings, todayISO())
  })

  /** Typed values that are old. */
  const reminders = computed<Reminder[]>(() => {
    const p = vault.payload
    return p ? buildReminders(p, p.reminderDays, todayISO()) : []
  })

  // ── Assets ─────────────────────────────────────────────────────────────────

  function addAsset(data: NewOtherAssetInput): string {
    const id = randomUUID()
    const displayName = assertName(data.displayName)
    if (data.sharePct !== undefined) assertShare(data.sharePct)
    if (data.initialDate !== undefined) assertValuationDate(data.initialDate)
    if (data.initialValue !== undefined && !Number.isFinite(data.initialValue)) throw new Error('Value must be a number.')
    if (data.metal !== undefined) {
      if (data.kind !== AssetKind.PreciousMetals) throw new Error('Only precious metals have a weight.')
      assertMetalHolding(data.metal)
    }
    if (data.discountPct !== undefined) {
      if (data.kind !== AssetKind.PrivateInvestment) throw new Error('Only private investments have a discount.')
      assertPercent(data.discountPct, 'Discount')
    }
    if (hasPurchaseDetails(data) && data.kind !== AssetKind.PreciousMetals) throw new Error('Only precious metals have a purchase and a sale.')
    assertPurchaseDetails(data)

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
        valuationMode: data.metal ? ValuationMode.Calculated : ValuationMode.Typed,
        currency: 'USD',
        closedOn: null,
        notes: data.notes ?? '',
      }
      if (data.metal) asset.metal = { ...data.metal }
      if (data.discountPct !== undefined) asset.discountPct = data.discountPct
      applyPurchaseDetails(asset, data)
      p.assets.push(asset)
      if (data.initialValue !== undefined) upsertValuation(p, id, data.initialDate ?? todayISO(), data.initialValue)
    })
    return id
  }

  function updateAsset(id: string, input: AssetUpdates): void {
    const updates = input.displayName !== undefined ? { ...input, displayName: assertName(input.displayName) } : input
    if (updates.sharePct !== undefined) assertShare(updates.sharePct)
    if (updates.metal) assertMetalHolding(updates.metal)
    if (updates.discountPct !== undefined) assertPercent(updates.discountPct, 'Discount')
    assertPurchaseDetails(updates)
    vault.mutatePayload((p) => {
      const asset = p.assets.find((a) => a.id === id)
      if (!asset) throw new Error('Asset not found.')
      if (updates.ownerId !== undefined) assertOwner(p, updates.ownerId)
      const { valuationMode, investable: investableFlag, metal, discountPct, purchasedOn, purchaseCost, soldPrice, ...rest } = updates
      const purchase: PurchaseDetails = { purchasedOn, purchaseCost, soldPrice }
      // Check the kind before the first change, so a refused update changes nothing.
      const isMetals = asset.kind === AssetKind.PreciousMetals && !isAccountAsset(asset)
      if (metal !== undefined && !isMetals) throw new Error('Only precious metals have a weight.')
      if (hasPurchaseDetails(purchase) && !isMetals) throw new Error('Only precious metals have a purchase and a sale.')
      if (discountPct !== undefined && (asset.kind !== AssetKind.PrivateInvestment || isAccountAsset(asset))) {
        throw new Error('Only private investments have a discount.')
      }
      Object.assign(asset, rest)
      if (investableFlag !== undefined) asset.investable = isBelowTotalKind(asset.kind) ? false : investableFlag
      // Only account kinds can be calculated from Positions.
      if (valuationMode !== undefined && isAccountAsset(asset)) asset.valuationMode = valuationMode
      if (metal !== undefined && !isAccountAsset(asset)) {
        // A weight makes the Asset calculated from the metal price; without one it is typed.
        if (metal === null) {
          delete asset.metal
          asset.valuationMode = ValuationMode.Typed
        } else {
          asset.metal = { ...metal }
          asset.valuationMode = ValuationMode.Calculated
        }
      }
      if (discountPct !== undefined && !isAccountAsset(asset)) asset.discountPct = discountPct
      if (!isAccountAsset(asset)) applyPurchaseDetails(asset, purchase)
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
    assertInterestRate(data.interestRatePct)

    vault.mutatePayload((p) => {
      const ownerId = data.ownerId ?? p.owners[0]?.id ?? ''
      assertOwner(p, ownerId)
      const linkedAssetId = data.linkedAssetId || null
      if (linkedAssetId !== null && !p.assets.some((a) => a.id === linkedAssetId)) throw new Error('Linked asset not found.')
      p.debts.push({
        id,
        displayName,
        ownerId,
        sharePct: data.sharePct ?? 100,
        linkedAssetId,
        interestRatePct: data.interestRatePct ?? null,
        closedOn: null,
        notes: data.notes ?? '',
      })
      if (data.initialValue !== undefined) upsertValuation(p, id, data.initialDate ?? todayISO(), data.initialValue)
    })
    return id
  }

  function updateDebt(id: string, input: DebtUpdates): void {
    const updates = input.displayName !== undefined ? { ...input, displayName: assertName(input.displayName) } : input
    if (updates.sharePct !== undefined) assertShare(updates.sharePct)
    assertInterestRate(updates.interestRatePct)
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
    checkBalances(date, entries)
    if (entries.length === 0) return 0
    vault.mutatePayload((p) => {
      for (const e of entries) upsertValuation(p, e.itemId, date, e.value)
    })
    return entries.length
  }

  /** Throws when `saveBalances` would not save these values. */
  function checkBalances(date: string, entries: readonly BalanceEntry[]): void {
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
  }

  function checkCash(date: string, changes: readonly CashChange[]): void {
    if (!vault.payload) throw new Error('Vault is locked')
    if (changes.some(({ amount }) => amount !== null)) assertValuationDate(date)
    for (const { accountId, amount } of changes) {
      cashAccountOf(vault.payload, accountId)
      if (amount !== null && !Number.isFinite(amount)) throw new Error('Every cash amount must be a number.')
    }
  }

  function saveCash(date: string, changes: readonly CashChange[]): void {
    checkCash(date, changes)
    if (changes.length === 0 || !vault.payload) return
    const next = calculateCashUpdate(toRaw(vault.payload), { date, changes }, todayISO())
    vault.mutatePayload((p) => Object.assign(p, next))
  }

  function removeValuation(id: string): void {
    vault.mutatePayload((p) => {
      p.valuations = p.valuations.filter((v) => v.id !== id)
    })
  }

  // ── After-tax rates and reminders ──────────────────────────────────────────

  function checkRates(updates: Partial<AfterTaxSettings>): void {
    for (const [name, value] of Object.entries(updates)) {
      if (value !== undefined) assertPercent(value, RATE_LABELS[name as keyof AfterTaxSettings] ?? 'A rate')
    }
  }

  function checkReminderDays(updates: Partial<ReminderDays>): void {
    for (const [kind, days] of Object.entries(updates)) {
      if (!(REMINDER_KINDS as readonly string[]).includes(kind)) throw new Error('This kind has no reminder.')
      if (days !== undefined && (!Number.isInteger(days) || days < 0 || days > 3650)) {
        throw new Error(`The ${ASSET_KIND_LABELS[kind as ReminderKind]} reminder must be a whole number of days from 0 to 3650.`)
      }
    }
  }

  function setAfterTaxSettings(updates: Partial<AfterTaxSettings>): void {
    checkRates(updates)
    vault.mutatePayload((p) => {
      p.afterTaxSettings = { ...p.afterTaxSettings, ...stripUndefined(updates) }
    })
  }

  function setReminderDays(updates: Partial<ReminderDays>): void {
    checkReminderDays(updates)
    vault.mutatePayload((p) => {
      p.reminderDays = { ...p.reminderDays, ...stripUndefined(updates) }
    })
  }

  /** Save rates and reminder ages together: both are checked first, so a refused save changes nothing. */
  function saveTaxSettings(rates: Partial<AfterTaxSettings>, days: Partial<ReminderDays>): void {
    checkRates(rates)
    checkReminderDays(days)
    vault.mutatePayload((p) => {
      p.afterTaxSettings = { ...p.afterTaxSettings, ...stripUndefined(rates) }
      p.reminderDays = { ...p.reminderDays, ...stripUndefined(days) }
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
    input,
    owners,
    snapshot,
    netWorth,
    investable,
    series,
    updateRows,
    cashRows,
    afterTaxSettings,
    reminderDays,
    afterTax,
    reminders,
    setAfterTaxSettings,
    setReminderDays,
    saveTaxSettings,
    addAsset,
    updateAsset,
    setAssetClosed,
    removeAsset,
    addDebt,
    updateDebt,
    setDebtClosed,
    removeDebt,
    saveBalances,
    checkBalances,
    checkCash,
    saveCash,
    removeValuation,
    addOwner,
    renameOwner,
    removeOwner,
    ownerUsage,
  }
})
