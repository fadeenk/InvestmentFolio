// ─────────────────────────────────────────────────────────────────────────────
// utils/migrate.ts
//
// Turns a decrypted payload into the current shape (schemaVersion 9).
//   • v1 files: Accounts become Assets, one Owner is created, cash balances
//     become Valuations.
//   • v2 files: gain the crypto fields (exchangeConnections, worthlessCoins).
//   • v3 files: gain the fund fields (fundData, fundOverrides).
//   • v4 files: gain the after-tax rates and the reminder ages, and lose the
//     Google Sheets client ID.
//   • v5 files: each Debt gains an interest rate (null). A precious-metals
//     Asset may gain a purchase date, a cost and a sold price (all optional).
//   • v6 files: the bank list gains Vestwell, so an older build refuses a v7 file
//     instead of misreading a Vestwell account.
//   • v7 files (also those written by a load script): missing fields get
//     defaults and records that point at nothing are dropped.
//   • v8 files: an account may hold an institution name and a coverage
//     (FDIC, SIPC, none), and the payload gains the user's insurance limits.
//   • v9 files: a transfer may move shares (securityTransfer), so an older build
//     refuses the file instead of reading the shares as cash.
// The payload is changed in place so fields this module does not know survive.
//
// A file is saved right after it is migrated, so this module never replaces a
// value it does not recognise: an unknown bank or account type is kept as it is,
// and an unknown asset kind or value mode stops the open. A new enum value or a
// new required field needs a schemaVersion bump.
// ─────────────────────────────────────────────────────────────────────────────

import {
  AccountType,
  AssetKind,
  AssetType,
  Bank,
  CompanySize,
  CostBasisMethod,
  Coverage,
  DateFormat,
  ImportSource,
  Metal,
  Region,
  Sector,
  Theme,
  TimeRange,
  TransactionType,
  ValuationMode,
  WeightUnit,
} from '@/types/enums'
import type {
  AfterTaxSettings,
  Asset,
  Debt,
  ExchangeConnection,
  FundHolding,
  FundOverride,
  FundProfile,
  MetalHolding,
  Owner,
  PriceGap,
  PricePoint,
  ReminderDays,
  SecurityTransfer,
  SyncSummary,
  Valuation,
  VaultPayload,
} from '@/types/vault'
import { defaultInvestable, defaultValuationMode, isAccountKind, kindForAccountType } from '@/utils/assetKinds'
import { randomUUID } from '@/utils/crypto'
import { OVERRIDE_CLASSES } from '@/utils/fundTables'
import { localDate, todayISO } from '@/utils/netWorth'
import { DEFAULT_REMINDER_DAYS, REMINDER_KINDS } from '@/utils/reminders'
import { DEFAULT_AFTER_TAX_SETTINGS } from '@/utils/taxDefaults'

export const SCHEMA_VERSION = 9
export const DEFAULT_OWNER_NAME = 'Me'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** Account types that older files wrote under another name. */
const LEGACY_ACCOUNT_TYPES: Record<string, AccountType> = { CASH: AccountType.CASH }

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
const ALL_METALS = Object.values(Metal)
const ALL_UNITS = Object.values(WeightUnit)
const ALL_MODES = Object.values(ValuationMode)
const ALL_COVERAGES = Object.values(Coverage)

/** The account type as written in the file; an old name is mapped, an unknown name is kept. */
function asAccountType(value: unknown): AccountType | undefined {
  if (typeof value !== 'string') return undefined
  return LEGACY_ACCOUNT_TYPES[value] ?? (value as AccountType)
}

const UNKNOWN_VALUE_MESSAGE = 'This file has a value that this version of iFolio does not know. Update iFolio to open it.'

export function createOwner(name: string): Owner {
  return { id: randomUUID(), name }
}

/** A new, empty payload at the current schema version. */
export function createEmptyPayload(): VaultPayload {
  return {
    schemaVersion: SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    lastSyncedAt: null,
    owners: [createOwner(DEFAULT_OWNER_NAME)],
    assets: [],
    debts: [],
    valuations: [],
    transactions: [],
    positions: [],
    taxLots: [],
    closedLots: [],
    dividends: [],
    priceHistory: {},
    lastSyncSummary: null,
    afterTaxSettings: { ...DEFAULT_AFTER_TAX_SETTINGS },
    reminderDays: { ...DEFAULT_REMINDER_DAYS },
    exchangeConnections: [],
    worthlessCoins: [],
    fundData: {},
    fundOverrides: {},
    insuranceLimits: {},
    metadata: {
      displayPreferences: {
        theme: Theme.SYSTEM,
        currencyFormat: 'USD',
        dateFormat: DateFormat.MM_DD_YYYY,
        defaultAccountFilter: null,
        defaultCostBasisMethod: CostBasisMethod.FIFO,
        defaultTimeRange: TimeRange.YTD,
      },
      costBasisMethodByAccount: {},
      lastSavedAt: null,
    },
  }
}

/** A metal holding with a known metal and unit, a weight above 0 and a purity above 0 and at most 100; otherwise undefined. */
function asMetalHolding(value: unknown): MetalHolding | undefined {
  if (!isRecord(value) || !isOneOf(ALL_METALS, value.metal) || !isOneOf(ALL_UNITS, value.unit)) return undefined
  const weight = value.weight
  const purityPct = value.purityPct
  if (typeof weight !== 'number' || !Number.isFinite(weight) || !(weight > 0)) return undefined
  if (typeof purityPct !== 'number' || !Number.isFinite(purityPct) || !(purityPct > 0) || purityPct > 100) return undefined
  return { metal: value.metal, weight, unit: value.unit, purityPct }
}

function asPercent(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100 ? value : fallback
}

/** Remove the fields that only a precious-metals Asset has. */
function dropMetalsOnlyFields(asset: Loose): void {
  delete asset.metal
  delete asset.purchasedOn
  delete asset.purchaseCost
  delete asset.soldPrice
}

/** A USD amount of 0 or more; otherwise null. */
function asAmountOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function asPercentOrNull(value: unknown): number | null {
  const n = asPercent(value, Number.NaN)
  return Number.isNaN(n) ? null : n
}

function normalizeAfterTaxSettings(value: unknown): AfterTaxSettings {
  const raw = isRecord(value) ? value : {}
  return {
    longTermRatePct: asPercent(raw.longTermRatePct, DEFAULT_AFTER_TAX_SETTINGS.longTermRatePct),
    shortTermRatePct: asPercent(raw.shortTermRatePct, DEFAULT_AFTER_TAX_SETTINGS.shortTermRatePct),
    incomeRatePct: asPercent(raw.incomeRatePct, DEFAULT_AFTER_TAX_SETTINGS.incomeRatePct),
    propertySaleCostPct: asPercent(raw.propertySaleCostPct, DEFAULT_AFTER_TAX_SETTINGS.propertySaleCostPct),
  }
}

function normalizeReminderDays(value: unknown): ReminderDays {
  const raw = isRecord(value) ? value : {}
  const days = { ...DEFAULT_REMINDER_DAYS }
  for (const kind of REMINDER_KINDS) {
    const n = raw[kind]
    if (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 3650) days[kind] = n
  }
  return days
}

function normalizeAsset(raw: Loose, ownerIds: Set<string>, defaultOwnerId: string, fallbackDate: string): Asset {
  const type = asAccountType(raw.type)

  let kind: AssetKind
  if (raw.kind === undefined) {
    kind = kindForAccountType(type === AccountType.CASH)
  } else if (isOneOf(ALL_KINDS, raw.kind)) {
    kind = raw.kind
  } else {
    throw new Error(UNKNOWN_VALUE_MESSAGE)
  }
  if (raw.valuationMode !== undefined && !isOneOf(ALL_MODES, raw.valuationMode)) throw new Error(UNKNOWN_VALUE_MESSAGE)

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
    // A precious-metals Asset with a weight is calculated from the metal price; every other non-account Asset is typed.
    const metal = kind === AssetKind.PreciousMetals ? asMetalHolding(raw.metal) : undefined
    const other: Loose = { ...base, valuationMode: metal ? ValuationMode.Calculated : ValuationMode.Typed }
    dropMetalsOnlyFields(other)
    delete other.discountPct
    if (metal) other.metal = metal
    if (kind === AssetKind.PreciousMetals) {
      const purchasedOn = asDateOrNull(raw.purchasedOn)
      if (purchasedOn !== null) other.purchasedOn = purchasedOn
      const purchaseCost = asAmountOrNull(raw.purchaseCost)
      if (purchaseCost !== null) other.purchaseCost = purchaseCost
      const soldPrice = asAmountOrNull(raw.soldPrice)
      if (soldPrice !== null) other.soldPrice = soldPrice
    }
    // A discount out of range is dropped (the default is 0), so a startup is never cut by a value nobody typed.
    if (kind === AssetKind.PrivateInvestment && typeof raw.discountPct === 'number' && raw.discountPct >= 0 && raw.discountPct <= 100) {
      other.discountPct = raw.discountPct
    }
    return other as unknown as Asset
  }

  const account: Loose = {
    ...base,
    kind,
    bank: typeof raw.bank === 'string' ? raw.bank : Bank.OTHER,
    type: type ?? (kind === AssetKind.Cash ? AccountType.CASH : AccountType.BROKERAGE),
    accountNumber: asString(raw.accountNumber, ''),
    currentBalance: asNumber(raw.currentBalance, 0),
    cashBalance: asNumber(raw.cashBalance, 0),
    lastUpdatedAt: asString(raw.lastUpdatedAt, fallbackDate),
  }
  if (raw.coverage !== undefined && !isOneOf(ALL_COVERAGES, raw.coverage)) throw new Error(UNKNOWN_VALUE_MESSAGE)
  if (typeof raw.institution === 'string' && raw.institution.trim()) account.institution = raw.institution.trim()
  else delete account.institution
  // Only a precious-metals Asset has a weight or a purchase, and only a private investment has a discount.
  dropMetalsOnlyFields(account)
  delete account.discountPct
  return account as unknown as Asset
}

function normalizeDebt(raw: Loose, ownerIds: Set<string>, defaultOwnerId: string, assetIds: Set<string>): Debt {
  return {
    ...raw,
    id: asString(raw.id, '') || randomUUID(),
    displayName: asString(raw.displayName, 'Unnamed debt'),
    ownerId: typeof raw.ownerId === 'string' && ownerIds.has(raw.ownerId) ? raw.ownerId : defaultOwnerId,
    sharePct: asShare(raw.sharePct),
    linkedAssetId: typeof raw.linkedAssetId === 'string' && assetIds.has(raw.linkedAssetId) ? raw.linkedAssetId : null,
    // A rate out of range is dropped rather than guessed.
    interestRatePct: asPercentOrNull(raw.interestRatePct),
    closedOn: asDateOrNull(raw.closedOn),
    notes: asString(raw.notes, ''),
  }
}

function normalizeConnection(raw: Loose, cryptoAssetIds: Set<string>): ExchangeConnection | null {
  const accountId = asString(raw.accountId, '')
  if (!cryptoAssetIds.has(accountId)) return null
  const base = {
    ...raw,
    id: asString(raw.id, '') || randomUUID(),
    accountId,
    lastSyncedAt: typeof raw.lastSyncedAt === 'string' ? raw.lastSyncedAt : null,
    startDate: asDateOrNull(raw.startDate),
  }
  if (raw.provider === 'coinbase') {
    const { rulesVersion, ...rest }: typeof base & { rulesVersion?: unknown } = base
    return {
      ...rest,
      provider: 'coinbase',
      keyName: asString(raw.keyName, ''),
      privateKey: asString(raw.privateKey, ''),
      ...(typeof rulesVersion === 'number' && Number.isFinite(rulesVersion) ? { rulesVersion } : {}),
    }
  }
  if (raw.provider === 'etherscan') {
    return {
      ...base,
      provider: 'etherscan',
      apiKey: asString(raw.apiKey, ''),
      address: asString(raw.address, ''),
      chainId: asNumber(raw.chainId, 1),
      lastBlock: asNumber(raw.lastBlock, 0),
    }
  }
  throw new Error(UNKNOWN_VALUE_MESSAGE)
}

const QUOTE_TYPES: readonly FundProfile['quoteType'][] = ['ETF', 'MUTUALFUND', 'EQUITY', 'OTHER']
const ALL_SECTORS = Object.values(Sector)
const ALL_REGIONS = Object.values(Region)
const ALL_SIZES = Object.values(CompanySize)

function asFraction(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

/** One saved Yahoo profile. A profile with no read time or no known quote type is dropped (the app reads it again). */
function normalizeProfile(raw: unknown, key: string): FundProfile | null {
  if (!isRecord(raw) || typeof raw.fetchedAt !== 'string' || Number.isNaN(Date.parse(raw.fetchedAt)) || !isOneOf(QUOTE_TYPES, raw.quoteType)) return null

  const sectors: FundProfile['sectors'] = {}
  if (isRecord(raw.sectors)) {
    for (const [name, weight] of Object.entries(raw.sectors)) {
      const fraction = asFraction(weight)
      if (isOneOf(ALL_SECTORS, name) && fraction !== null) sectors[name] = fraction
    }
  }

  const holdings: FundHolding[] = []
  if (Array.isArray(raw.holdings)) {
    for (const h of raw.holdings.filter(isRecord)) {
      const weight = asFraction(h.weight)
      if (typeof h.symbol === 'string' && weight !== null) holdings.push({ symbol: h.symbol.toUpperCase(), name: asString(h.name, h.symbol), weight })
    }
  }

  let mix: FundProfile['mix'] = null
  if (isRecord(raw.mix)) {
    const stock = asFraction(raw.mix.stock)
    const bond = asFraction(raw.mix.bond)
    const cash = asFraction(raw.mix.cash)
    const other = asFraction(raw.mix.other)
    if (stock !== null && bond !== null && cash !== null && other !== null) mix = { stock, bond, cash, other }
  }

  return {
    symbol: key,
    name: typeof raw.name === 'string' ? raw.name : null,
    quoteType: raw.quoteType,
    category: typeof raw.category === 'string' ? raw.category : null,
    mix,
    sectors,
    holdings,
    sector: isOneOf(ALL_SECTORS, raw.sector) ? raw.sector : null,
    country: typeof raw.country === 'string' ? raw.country : null,
    marketCap: asFraction(raw.marketCap),
    fetchedAt: raw.fetchedAt,
  }
}

function normalizeFundData(value: unknown): Record<string, FundProfile> {
  const result: Record<string, FundProfile> = {}
  if (!isRecord(value)) return result
  for (const [name, raw] of Object.entries(value)) {
    const key = name.trim().toUpperCase()
    const profile = key ? normalizeProfile(raw, key) : null
    if (profile) result[key] = profile
  }
  return result
}

/** Limits the user typed: a limit that is not a positive number is dropped. */
function normalizeInsuranceLimits(value: unknown): Record<string, number> {
  const result: Record<string, number> = {}
  if (!isRecord(value)) return result
  for (const [key, limit] of Object.entries(value)) {
    if (typeof limit === 'number' && Number.isFinite(limit) && limit > 0) result[key] = limit
  }
  return result
}

/** A name with a value that is no ticker and not null is dropped: the Update page asks for it again. */
function normalizeFundTickers(raw: Loose): Record<string, string | null> {
  const result: Record<string, string | null> = {}
  for (const [name, ticker] of Object.entries(raw)) {
    const key = name.trim().toUpperCase()
    if (!key) continue
    if (ticker === null) result[key] = null
    else if (typeof ticker === 'string' && ticker.trim()) result[key] = ticker.trim().toUpperCase()
  }
  return result
}

/** The user's overrides. A field with a value this app does not know is dropped; an override left empty is dropped. */
function normalizeOverrides(value: unknown): Record<string, FundOverride> {
  const result: Record<string, FundOverride> = {}
  if (!isRecord(value)) return result
  for (const [name, raw] of Object.entries(value)) {
    const key = name.trim().toUpperCase()
    if (!key || !isRecord(raw)) continue
    const override: FundOverride = {}
    if (isOneOf(OVERRIDE_CLASSES, raw.assetClass)) override.assetClass = raw.assetClass
    // A whole class wins over a mix, so the mix beside it is dropped.
    if (isRecord(raw.mix) && !override.assetClass) {
      const stock = asFraction(raw.mix.stock)
      const bond = asFraction(raw.mix.bond)
      const cash = asFraction(raw.mix.cash)
      if (stock !== null && bond !== null && cash !== null && stock + bond + cash > 0) override.mix = { stock, bond, cash }
    }
    if (isOneOf(ALL_REGIONS, raw.region)) override.region = raw.region
    if (isOneOf(ALL_SIZES, raw.size)) override.size = raw.size
    if (typeof raw.proxy === 'string' && raw.proxy.trim() !== '') override.proxy = raw.proxy.trim().toUpperCase()
    if (typeof raw.lookThrough === 'boolean') override.lookThrough = raw.lookThrough
    if (Object.keys(override).length > 0) result[key] = override
  }
  return result
}

function normalizeSecurityTransfer(raw: Loose): SecurityTransfer {
  return {
    sameShares: typeof raw.sameShares === 'boolean' ? raw.sameShares : null,
    costBasis: typeof raw.costBasis === 'number' && Number.isFinite(raw.costBasis) && raw.costBasis >= 0 ? raw.costBasis : null,
    acquiredOn: asDateOrNull(raw.acquiredOn),
  }
}

/**
 * Builds before schema version 9 imported a Schwab "Security Transfer" row as a purchase at price 0. The sign of its
 * quantity stays: below 0, the shares left, and Positions asks about them.
 */
function convertSchwabTransfers(transactions: Loose[], assets: readonly Asset[]): void {
  const schwabIds = new Set(assets.filter((a) => 'bank' in a && a.bank === Bank.SCHWAB).map((a) => a.id))
  for (const tx of transactions) {
    if (!schwabIds.has(asString(tx.accountId, '')) || tx.importSource !== ImportSource.CSV_IMPORT) continue
    if (tx.type !== TransactionType.Buy || tx.price !== 0 || !asNumber(tx.quantity, 0) || !tx.symbol) continue
    tx.type = TransactionType.TRANSFER_IN
    tx.securityTransfer = {}
  }
}

/** Builds before schema version 9 did not save the date of a price: it is the last close, or a quote read on the day of the Position. */
function datePrices(p: Loose, cryptoAssetIds: ReadonlySet<string>, today: string): void {
  const history = p.priceHistory as Loose
  for (const position of (p.positions as unknown[]).filter(isRecord)) {
    if (typeof position.pricedOn === 'string' || position.assetType === AssetType.CashEquivalent) continue
    if (cryptoAssetIds.has(asString(position.accountId, ''))) continue
    const closes = history[asString(position.symbol, '').toUpperCase()]
    const last: unknown = Array.isArray(closes) ? closes.at(-1) : undefined
    if (isRecord(last) && typeof last.close === 'number' && Math.round(last.close * 100) / 100 === position.currentPrice) {
      position.pricedOn = last.date
    } else if (isRecord(last) || position.currentPrice !== position.avgCost) {
      // With no close, a price equal to the average cost is not a price: nothing was read.
      position.pricedOn = localDate(asString(position.snapshotAt, ''), today)
    }
  }
}

/** Builds before schema version 9 let every edit change the Sync time and every crypto Sync replace the import summary. */
function repairSyncTimes(p: Loose, connections: readonly ExchangeConnection[], transactions: readonly Loose[]): void {
  p.lastSyncedAt = connections.reduce<string | null>((newest, c) => (c.lastSyncedAt && c.lastSyncedAt > (newest ?? '') ? c.lastSyncedAt : newest), null)

  const summary = p.lastSyncSummary
  if (!isRecord(summary) || (summary.transactionsUpdated === undefined && !summary.positionsUpdated)) return
  const times = transactions.filter((tx) => tx.importSource === ImportSource.CSV_IMPORT).map((tx) => asString(tx.importedAt, ''))
  const newest = times.reduce((a, b) => (b > a ? b : a), '')
  const imported: SyncSummary = {
    startedAt: newest,
    completedAt: newest,
    accountsSynced: 0,
    transactionsAdded: times.filter((time) => time === newest).length,
    positionsUpdated: 0,
    deduplicatedCount: 0,
    errors: [],
  }
  p.lastSyncSummary = newest ? imported : null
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
 * Keep the date and the close of each day, oldest first. Older builds saved the whole Yahoo candle, and a 0 for a day
 * whose close Yahoo did not have yet.
 */
function normalizePriceHistory(raw: unknown): Record<string, PricePoint[]> {
  const history: Record<string, PricePoint[]> = {}
  for (const [symbol, points] of Object.entries(isRecord(raw) ? raw : {})) {
    if (!Array.isArray(points)) continue
    const closes: PricePoint[] = []
    let isSorted = true
    for (const point of points) {
      if (!isRecord(point) || typeof point.date !== 'string' || typeof point.close !== 'number' || !(point.close > 0)) continue
      if (closes.length > 0 && point.date < closes[closes.length - 1]!.date) isSorted = false
      closes.push({ date: point.date, close: point.close })
    }
    history[symbol] = isSorted ? closes : closes.sort((a, b) => a.date.localeCompare(b.date))
  }
  return history
}

function normalizePriceGaps(raw: Loose): Record<string, PriceGap> {
  const gaps: Record<string, PriceGap> = {}
  for (const [symbol, gap] of Object.entries(raw)) {
    if (isRecord(gap) && typeof gap.from === 'string' && typeof gap.askedOn === 'string') gaps[symbol] = { from: gap.from, askedOn: gap.askedOn }
  }
  return gaps
}

/** Fill every top-level field a load script may leave out. */
function fillTopLevelDefaults(p: Loose): void {
  const defaults = createEmptyPayload()
  if (typeof p.createdAt !== 'string') p.createdAt = defaults.createdAt
  if (p.lastSyncedAt === undefined) p.lastSyncedAt = null
  if (p.lastSyncSummary === undefined) p.lastSyncSummary = null
  // An older file may hold `googleSheetsClientId`; nothing reads it, so it is removed.
  delete p.googleSheetsClientId
  p.afterTaxSettings = normalizeAfterTaxSettings(p.afterTaxSettings)
  p.reminderDays = normalizeReminderDays(p.reminderDays)
  for (const key of ['transactions', 'positions', 'taxLots', 'closedLots', 'dividends'] as const) {
    if (!Array.isArray(p[key])) p[key] = []
  }
  p.priceHistory = normalizePriceHistory(p.priceHistory)
  if (isRecord(p.priceGaps)) p.priceGaps = normalizePriceGaps(p.priceGaps)
  else delete p.priceGaps
  if (typeof p.lastFullSyncAt !== 'string') delete p.lastFullSyncAt
  if (typeof p.syncOnOpen !== 'boolean') delete p.syncOnOpen
  p.worthlessCoins = Array.isArray(p.worthlessCoins)
    ? [...new Set(p.worthlessCoins.filter((c): c is string => typeof c === 'string').map((c) => c.toUpperCase()))]
    : []

  p.fundData = normalizeFundData(p.fundData)
  p.fundOverrides = normalizeOverrides(p.fundOverrides)
  p.insuranceLimits = normalizeInsuranceLimits(p.insuranceLimits)
  if (isRecord(p.fundTickers)) p.fundTickers = normalizeFundTickers(p.fundTickers)
  else delete p.fundTickers

  const metadata = isRecord(p.metadata) ? p.metadata : {}
  const prefs = isRecord(metadata.displayPreferences) ? metadata.displayPreferences : {}
  p.metadata = {
    ...metadata,
    displayPreferences: { ...defaults.metadata.displayPreferences, ...prefs },
    costBasisMethodByAccount: isRecord(metadata.costBasisMethodByAccount) ? metadata.costBasisMethodByAccount : {},
    lastSavedAt: typeof metadata.lastSavedAt === 'string' ? metadata.lastSavedAt : null,
  }
}

/**
 * Bring a decrypted payload to the current schema. Throws when the file is newer than this app,
 * or holds an asset kind or value mode this app does not know.
 * Safe to call on every open: a current payload is only filled with defaults.
 */
export function normalizePayload(input: unknown): NormalizeResult {
  const p = (isRecord(input) ? input : {}) as Loose
  const version = typeof p.schemaVersion === 'number' ? p.schemaVersion : 1
  if (version > SCHEMA_VERSION) {
    throw new Error('This file was saved by a newer version of iFolio. Update iFolio to open it.')
  }
  const migrated = version < SCHEMA_VERSION
  const fromV1 = version < 2
  const today = todayISO()

  fillTopLevelDefaults(p)

  const owners: Owner[] = Array.isArray(p.owners)
    ? p.owners.filter(isRecord).map((o) => ({ id: asString(o.id, '') || randomUUID(), name: asString(o.name, DEFAULT_OWNER_NAME) }))
    : []
  if (owners.length === 0) owners.push(createOwner(DEFAULT_OWNER_NAME))
  const ownerIds = new Set(owners.map((o) => o.id))
  const defaultOwnerId = owners[0]!.id

  const fallbackDate = asString(p.createdAt, new Date().toISOString())
  const assets: Asset[] = (Array.isArray(p.assets) ? p.assets : []).filter(isRecord).map((raw) => normalizeAsset(raw, ownerIds, defaultOwnerId, fallbackDate))
  const legacyCashValuations: Valuation[] = []

  if (fromV1) {
    const legacy = (Array.isArray(p.accounts) ? p.accounts : []).filter(isRecord)
    for (const raw of legacy) {
      const asset = normalizeAsset(raw, ownerIds, defaultOwnerId, fallbackDate)
      assets.push(asset)
      if (asset.kind === AssetKind.Cash && typeof raw.currentBalance === 'number' && Number.isFinite(raw.currentBalance)) {
        // A cash account keeps its balance as one Valuation dated its last update (local date).
        legacyCashValuations.push({
          id: randomUUID(),
          itemId: asset.id,
          date: localDate(asString(raw.lastUpdatedAt, ''), today),
          value: raw.currentBalance,
        })
      }
    }
    delete p.accounts
  }

  const assetIds = new Set(assets.map((a) => a.id))
  const cryptoAssetIds = new Set(assets.filter((a) => a.kind === AssetKind.Crypto).map((a) => a.id))
  const debts = (Array.isArray(p.debts) ? p.debts : []).filter(isRecord).map((raw) => normalizeDebt(raw, ownerIds, defaultOwnerId, assetIds))
  const itemIds = new Set([...assetIds, ...debts.map((d) => d.id)])

  const connections = (Array.isArray(p.exchangeConnections) ? p.exchangeConnections : [])
    .filter(isRecord)
    .map((raw) => normalizeConnection(raw, cryptoAssetIds))
    .filter((c): c is ExchangeConnection => c !== null)
  p.exchangeConnections = connections

  const transactions = (p.transactions as unknown[]).filter(isRecord)
  if (version < 9) {
    convertSchwabTransfers(transactions, assets)
    datePrices(p, cryptoAssetIds, today)
    repairSyncTimes(p, connections, transactions)
  }
  for (const tx of transactions) {
    if (isRecord(tx.securityTransfer)) tx.securityTransfer = normalizeSecurityTransfer(tx.securityTransfer)
    else delete tx.securityTransfer
  }

  p.owners = owners
  p.assets = assets
  p.debts = debts
  p.valuations = normalizeValuations([...(Array.isArray(p.valuations) ? p.valuations : []), ...legacyCashValuations], itemIds)
  p.schemaVersion = SCHEMA_VERSION

  return { payload: p as unknown as VaultPayload, migrated }
}
