// ─────────────────────────────────────────────────────────────────────────────
// utils/migrate.ts
//
// Turns a decrypted payload into the current shape (schemaVersion 2).
//   • v1 files: Accounts become Assets, one Owner is created, cash balances
//     become Valuations.
//   • v2 files (also those written by a load script): missing optional fields
//     get defaults and records that point at nothing are dropped.
// The payload is changed in place so fields this module does not know survive.
// ─────────────────────────────────────────────────────────────────────────────

import { AccountType, AssetKind, Bank, ValuationMode } from '@/types/enums'
import type { Asset, Debt, Owner, Valuation, VaultPayload } from '@/types/vault'
import { defaultInvestable, defaultValuationMode, isAccountKind, kindForAccountType } from '@/utils/assetKinds'
import { randomUUID } from '@/utils/crypto'
import { todayISO } from '@/utils/netWorth'

export const SCHEMA_VERSION = 2
export const DEFAULT_OWNER_NAME = 'Me'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export interface NormalizeResult {
  payload: VaultPayload
  /** True when the payload came from an older schema version and was upgraded. */
  migrated: boolean
}

type Loose = Record<string, unknown>

function isRecord(value: unknown): value is Loose {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function asShare(value: unknown): number {
  const n = asNumber(value, 100)
  return Math.min(100, Math.max(0, n))
}

function asDateOrNull(value: unknown): string | null {
  return typeof value === 'string' && ISO_DATE.test(value) ? value : null
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value)
}

const ALL_KINDS = Object.values(AssetKind)
const ALL_MODES = Object.values(ValuationMode)
const ALL_BANKS = Object.values(Bank)
const ALL_ACCOUNT_TYPES = Object.values(AccountType)

export function createOwner(name: string): Owner {
  return { id: randomUUID(), name }
}

function normalizeAsset(raw: Loose, ownerIds: Set<string>, defaultOwnerId: string, fallbackDate: string): Asset {
  const type = isOneOf(ALL_ACCOUNT_TYPES, raw.type) ? raw.type : undefined
  const kind: AssetKind = isOneOf(ALL_KINDS, raw.kind) ? raw.kind : kindForAccountType(type === AccountType.CASH)
  const ownerId = typeof raw.ownerId === 'string' && ownerIds.has(raw.ownerId) ? raw.ownerId : defaultOwnerId

  const base = {
    ...raw,
    id: asString(raw.id, '') || randomUUID(),
    kind,
    displayName: asString(raw.displayName, 'Unnamed asset'),
    ownerId,
    sharePct: asShare(raw.sharePct),
    investable: typeof raw.investable === 'boolean' ? raw.investable : defaultInvestable(kind),
    valuationMode: isOneOf(ALL_MODES, raw.valuationMode) ? raw.valuationMode : defaultValuationMode(kind),
    currency: asString(raw.currency, 'USD'),
    closedOn: asDateOrNull(raw.closedOn),
    notes: asString(raw.notes, ''),
  }

  if (!isAccountKind(kind)) {
    return base as unknown as Asset
  }

  return {
    ...base,
    kind,
    bank: isOneOf(ALL_BANKS, raw.bank) ? raw.bank : Bank.OTHER,
    type: type ?? (kind === AssetKind.Cash ? AccountType.CASH : AccountType.BROKERAGE),
    accountNumber: asString(raw.accountNumber, ''),
    currentBalance: asNumber(raw.currentBalance, 0),
    cashBalance: asNumber(raw.cashBalance, 0),
    lastUpdatedAt: asString(raw.lastUpdatedAt, fallbackDate),
  } as unknown as Asset
}

function normalizeDebt(raw: Loose, ownerIds: Set<string>, defaultOwnerId: string, assetIds: Set<string>): Debt {
  return {
    ...raw,
    id: asString(raw.id, '') || randomUUID(),
    displayName: asString(raw.displayName, 'Unnamed debt'),
    ownerId: typeof raw.ownerId === 'string' && ownerIds.has(raw.ownerId) ? raw.ownerId : defaultOwnerId,
    sharePct: asShare(raw.sharePct),
    linkedAssetId: typeof raw.linkedAssetId === 'string' && assetIds.has(raw.linkedAssetId) ? raw.linkedAssetId : null,
    closedOn: asDateOrNull(raw.closedOn),
    notes: asString(raw.notes, ''),
  }
}

function normalizeValuations(list: unknown[], itemIds: Set<string>): Valuation[] {
  // One Valuation per item and date: the last one in the list wins.
  const byKey = new Map<string, Valuation>()
  for (const raw of list) {
    if (!isRecord(raw)) continue
    const itemId = asString(raw.itemId, '')
    const date = asDateOrNull(raw.date)
    if (!itemIds.has(itemId) || date === null) continue
    if (typeof raw.value !== 'number' || !Number.isFinite(raw.value)) continue
    byKey.set(`${itemId}|${date}`, { ...raw, id: asString(raw.id, '') || randomUUID(), itemId, date, value: raw.value } as Valuation)
  }
  return [...byKey.values()]
}

/**
 * Bring a decrypted payload to the current schema. Throws when the file is newer than this app.
 * Safe to call on every open: a current payload is only filled with defaults.
 */
export function normalizePayload(input: unknown): NormalizeResult {
  const p = (isRecord(input) ? input : {}) as Loose
  const version = typeof p.schemaVersion === 'number' ? p.schemaVersion : 1
  if (version > SCHEMA_VERSION) {
    throw new Error('This file was saved by a newer version of iFolio. Update iFolio to open it.')
  }
  const migrated = version < SCHEMA_VERSION
  const today = todayISO()

  const owners: Owner[] = Array.isArray(p.owners)
    ? p.owners.filter(isRecord).map((o) => ({ id: asString(o.id, '') || randomUUID(), name: asString(o.name, DEFAULT_OWNER_NAME) }))
    : []
  if (owners.length === 0) owners.push(createOwner(DEFAULT_OWNER_NAME))
  const ownerIds = new Set(owners.map((o) => o.id))
  const defaultOwnerId = owners[0]!.id

  const fallbackDate = asString(p.createdAt, new Date().toISOString())
  const assets: Asset[] = (Array.isArray(p.assets) ? p.assets : []).filter(isRecord).map((raw) => normalizeAsset(raw, ownerIds, defaultOwnerId, fallbackDate))
  const legacyCashValuations: Valuation[] = []

  if (migrated) {
    const legacy = (Array.isArray(p.accounts) ? p.accounts : []).filter(isRecord)
    for (const raw of legacy) {
      const asset = normalizeAsset(raw, ownerIds, defaultOwnerId, fallbackDate)
      assets.push(asset)
      if (asset.kind === AssetKind.Cash) {
        // A cash account keeps its balance as one Valuation dated its last update.
        const updated = asString(raw.lastUpdatedAt, '').slice(0, 10)
        legacyCashValuations.push({
          id: randomUUID(),
          itemId: asset.id,
          date: ISO_DATE.test(updated) ? updated : today,
          value: asNumber(raw.currentBalance, 0),
        })
      }
    }
    delete p.accounts
  }

  const assetIds = new Set(assets.map((a) => a.id))
  const debts = (Array.isArray(p.debts) ? p.debts : []).filter(isRecord).map((raw) => normalizeDebt(raw, ownerIds, defaultOwnerId, assetIds))
  const itemIds = new Set([...assetIds, ...debts.map((d) => d.id)])

  p.owners = owners
  p.assets = assets
  p.debts = debts
  p.valuations = normalizeValuations([...(Array.isArray(p.valuations) ? p.valuations : []), ...legacyCashValuations], itemIds)
  p.schemaVersion = SCHEMA_VERSION

  return { payload: p as unknown as VaultPayload, migrated }
}
