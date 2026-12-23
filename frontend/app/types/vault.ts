import type {
  Bank,
  AccountType,
  AllocationClass,
  Coverage,
  AssetKind,
  CompanySize,
  Region,
  Sector,
  TransactionType,
  AssetType,
  CostBasisMethod,
  CryptoIncomeType,
  DateFormat,
  ImportSource,
  Metal,
  Theme,
  TimeRange,
  ValuationMode,
  WeightUnit,
} from './enums'
/**
 * Top-level decrypted JSON payload stored inside the .foli vault file.
 * Every field written here will be AES-256-GCM encrypted at rest.
 */
export interface SyncSummary {
  startedAt: string
  completedAt: string | null
  accountsSynced: number
  transactionsAdded: number
  /** Saved records that took a new fee from the source. */
  transactionsUpdated?: number
  positionsUpdated: number
  deduplicatedCount: number
  errors: string[]
}

/**
 * Days with no saved close that Yahoo could not fill (YYYY-MM-DD). They start after `from`, which is the last close before
 * them or the first day that needs a price. `askedOn` is the day of the read.
 */
export interface PriceGap {
  from: string
  askedOn: string
}

export interface VaultPayload {
  schemaVersion: number
  createdAt: string // ISO 8601
  lastSyncedAt: string | null // ISO 8601, the last Sync that read exchange records
  /** When the last Sync ended in which every source answered. */
  lastFullSyncAt?: string // ISO 8601
  /** False when the user turned off "Sync when I open the file". */
  syncOnOpen?: boolean
  /** People or entities that own Assets and Debts. */
  owners: Owner[]
  /** Everything the user owns. Account kinds (investment, cash, crypto) hold transactions and Positions. */
  assets: Asset[]
  /** Everything the user owes. */
  debts: Debt[]
  /** Dated values of typed Assets and Debts. */
  valuations: Valuation[]
  transactions: Transaction[]
  positions: Position[]
  taxLots: TaxLot[]
  closedLots: ClosedLot[]
  dividends: IncomeRecord[]
  /**
   * Symbol → ordered array of daily price points.
   * Used for portfolio value charting without requiring a live API call.
   */
  priceHistory: Record<string, PricePoint[]>
  /** By the same symbol as `priceHistory`. */
  priceGaps?: Record<string, PriceGap>
  metadata: VaultMetadata
  lastSyncSummary: SyncSummary | null
  /** Rates for the after-tax view. */
  afterTaxSettings: AfterTaxSettings
  /** Days after which a typed value is old, for each kind that has a reminder. 0 turns the reminder off. */
  reminderDays: ReminderDays
  /** Read-only exchange and wallet keys for Sync. They live only in this encrypted file (ADR 0002). */
  exchangeConnections: ExchangeConnection[]
  /** Coins (upper-case tickers) the user marked worthless. Their Positions are worth 0. */
  worthlessCoins: string[]
  /** What Yahoo said about each fund or stock (upper-case symbol → profile). Saved for 30 days. */
  fundData: Record<string, FundProfile>
  /** What the user changed for one holding (upper-case symbol or name → override). */
  fundOverrides: Record<string, FundOverride>
  /**
   * The ticker of each fund name in an Optum file (upper-case name → ticker), or null when the user said that it has none.
   * Optional, so an older file has the same schemaVersion.
   */
  fundTickers?: Record<string, string | null>
  /** Insurance limits the user typed, in USD, by `insuranceKey(coverage, institution)`. They replace the built-in limit. */
  insuranceLimits: Record<string, number>
}

/** The rates of the after-tax view. All are percentages from 0 to 100. */
export interface AfterTaxSettings {
  /** Tax on gains of lots held for more than a year. */
  longTermRatePct: number
  /** Tax on gains of lots held for a year or less. */
  shortTermRatePct: number
  /** Income tax on the whole balance of a traditional 401k or IRA. */
  incomeRatePct: number
  /** Selling costs of a property, as a percent of its value. */
  propertySaleCostPct: number
}

/** The kinds that have a typed value and an old-value reminder. */
export type ReminderKind = AssetKind.Property | AssetKind.Vehicle | AssetKind.PrivateInvestment | AssetKind.LentOut

/** Days after which a typed value is old. 0 turns the reminder off. */
export type ReminderDays = Record<ReminderKind, number>

/** Weight and purity of a precious-metals Asset. With a weight, the app prices the Asset from Yahoo. */
export interface MetalHolding {
  metal: Metal
  /** In `unit`. Above 0. */
  weight: number
  unit: WeightUnit
  /** Percent of pure metal (24 karat is 100, 14 karat is 58.5). Above 0, at most 100. */
  purityPct: number
}

/** Share of a fund in stock, bonds, cash and other. Fractions of the fund (0 to 1). */
export interface FundMix {
  stock: number
  bond: number
  cash: number
  other: number
}

export interface FundHolding {
  symbol: string
  name: string
  /** Fraction of the fund (0 to 1). */
  weight: number
}

/** What the Worker returns for one symbol, plus the time it was read. */
export interface FundProfile {
  symbol: string
  name: string | null
  quoteType: 'ETF' | 'MUTUALFUND' | 'EQUITY' | 'OTHER'
  /** Yahoo's category name, for example "Large Blend". */
  category: string | null
  /** Null when Yahoo gives no mix. */
  mix: FundMix | null
  /** Fraction of the stock part in each sector. Empty when Yahoo gives none. */
  sectors: Partial<Record<Sector, number>>
  /** The top holdings (at most 10). */
  holdings: FundHolding[]
  /** Single stocks only. */
  sector: Sector | null
  country: string | null
  marketCap: number | null
  /** ISO 8601 time of the read. */
  fetchedAt: string
}

/** Classes a user can give a whole holding. The stock classes come from a mix and a region instead. */
export type OverrideClass = Exclude<AllocationClass, AllocationClass.UsStocks | AllocationClass.IntlStocks | AllocationClass.Unclassified>

/** The user's own data for one holding. Each field is optional; Yahoo's data fills what is left out. */
export interface FundOverride {
  /** The whole holding is in this class. */
  assetClass?: OverrideClass
  /** Stock, bond and cash fractions. They are scaled to add up to 1. */
  mix?: { stock: number; bond: number; cash: number }
  /** One region for the stock part. */
  region?: Region
  /** One company size for the stock part. */
  size?: CompanySize
  /** A public ticker whose data this holding uses. */
  proxy?: string
  /** True forces the fund-of-funds look-through, false stops it. */
  lookThrough?: boolean
}

export type ExchangeProvider = 'coinbase' | 'etherscan'

interface ExchangeConnectionBase {
  id: string
  /** The crypto Asset that holds the records this connection syncs. */
  accountId: string
  /** ISO 8601 timestamp of the last successful Sync; null before the first one. */
  lastSyncedAt: string | null
  /**
   * First date (YYYY-MM-DD) that Sync keeps. Records before it are ignored. Set it to the day after the
   * last record of a history that a script loaded, so Sync does not add that history again. Null keeps all.
   */
  startDate: string | null
}

/** A Coinbase API key (the CDP "view" kind). The browser signs each request with the private key. */
export interface CoinbaseConnection extends ExchangeConnectionBase {
  provider: 'coinbase'
  /** The key name, for example `organizations/.../apiKeys/...`. */
  keyName: string
  /** PEM text of the EC private key. */
  privateKey: string
  /**
   * The Coinbase rules (`COINBASE_RULES_VERSION`) of the last full read. When the rules are newer, the next Sync
   * reads every page once, so records that older rules skipped come in. Missing before the first full read.
   */
  rulesVersion?: number
}

/** One Ethereum address read through Etherscan. */
export interface EtherscanConnection extends ExchangeConnectionBase {
  provider: 'etherscan'
  apiKey: string
  address: string
  /** Chain id for Etherscan API v2 (1 is Ethereum mainnet). */
  chainId: number
  /** Highest block already synced; the next Sync starts here. 0 before the first one. */
  lastBlock: number
}

export type ExchangeConnection = CoinbaseConnection | EtherscanConnection

// ─────────────────────────────────────────────────────────────────────────────
// Vault metadata & user preferences
// ─────────────────────────────────────────────────────────────────────────────

export interface VaultMetadata {
  displayPreferences: DisplayPreferences
  /** Per-account cost basis method override (accountId → method). */
  costBasisMethodByAccount: Record<string, CostBasisMethod>
  /** ISO 8601 timestamp of the last full vault save. */
  lastSavedAt: string | null
}

export interface DisplayPreferences {
  theme: Theme
  currencyFormat: string
  dateFormat: DateFormat
  defaultAccountFilter: string | null
  defaultCostBasisMethod: CostBasisMethod
  defaultTimeRange: TimeRange
}

/** Account kinds: Assets that hold transactions and Positions. */
export type AccountKind = AssetKind.Investment | AssetKind.Cash | AssetKind.Crypto

/** Fields every Asset has. */
export interface AssetBase {
  id: string
  displayName: string
  ownerId: string
  /** Percentage of this Asset that counts for the user (0 to 100). */
  sharePct: number
  /** True when the Asset counts in Investable assets. */
  investable: boolean
  valuationMode: ValuationMode
  /** Only USD for now. */
  currency: string
  /** Date (YYYY-MM-DD) the Asset ended. Its value is 0 on and after this date. */
  closedOn: string | null
  notes: string
}

/** An Asset of any kind other than the account kinds (property, vehicle, metals, private investment, money lent out, unvested stock). */
export interface OtherAsset extends AssetBase {
  kind: Exclude<AssetKind, AccountKind>
  /** Precious metals only. While set, the value is calculated from the metal price. */
  metal?: MetalHolding
  /** Private investments only: the after-tax discount of this item (0 to 100). */
  discountPct?: number
  /** Precious metals only: date (YYYY-MM-DD) the item was bought. A weighed item has no metal value before it. */
  purchasedOn?: string
  /** Precious metals only: USD paid for the item (0 or more). */
  purchaseCost?: number
  /** Precious metals only: USD received for the item (0 or more). The sale date is `closedOn`. */
  soldPrice?: number
}

/** Anything the user owes. Its balance owed is kept as Valuations (positive numbers). */
export interface Debt {
  id: string
  displayName: string
  ownerId: string
  /** Percentage of this Debt that counts for the user (0 to 100). */
  sharePct: number
  /** The Asset this Debt paid for, or null. */
  linkedAssetId: string | null
  /** Yearly interest rate in percent (2.625 is 2.625%), from 0 to 100. Null when the user has not set one. */
  interestRatePct: number | null
  closedOn: string | null
  notes: string
}

/** The value of one Asset or Debt on one date. */
export interface Valuation {
  id: string
  /** Asset id or Debt id. */
  itemId: string
  date: string // YYYY-MM-DD
  /** USD. For a Debt, the balance owed (positive). */
  value: number
  note?: string
}

export interface Owner {
  id: string
  name: string
}

/** An Asset of an account kind (investment, cash or crypto). */
export interface Account extends AssetBase {
  kind: AccountKind
  bank: Bank
  /** Name of the bank or broker, typed by the user. Accounts with the same name are one institution. Empty: the `bank` label. */
  institution?: string
  /** Leave out for the kind's default (cash FDIC, investment SIPC, crypto none). */
  coverage?: Coverage
  type: AccountType
  /** Full account number. Always encrypted at rest as part of the vault payload. */
  accountNumber: string
  /** Total market value of all positions + cash at last sync. */
  currentBalance: number
  /** Uninvested cash. For CASH accounts this equals currentBalance. */
  cashBalance: number
  lastUpdatedAt: string // ISO 8601
  /** Daily balance history for charting. Populated by market data sync. */
  balanceHistory?: BalancePoint[]
}

export type Asset = Account | OtherAsset

/** A single day's total account balance for time-series charting. */
export interface BalancePoint {
  date: string // YYYY-MM-DD
  balance: number
}

export interface Transaction {
  id: string
  /** Source record ID for deduplication; null when unavailable. */
  externalId: string | null

  accountId: string
  type: TransactionType
  assetType: AssetType
  symbol: string
  description: string
  quantity: number | null
  price: number
  date: string
  fees: number
  importSource: ImportSource
  /** ISO 8601 timestamp of when this record was imported/entered. */
  importedAt: string
  /** Optional free-text note added by the user. */
  notes: string | null
  /**
   * Pairs the two legs of a coin-for-coin trade (a Sell and a Buy) or of a transfer between the
   * user's own wallets (a TRANSFER_OUT and a TRANSFER_IN). Crypto accounts only.
   */
  linkId?: string | null
  /**
   * The source did not say what this record is (a Coinbase `tx`), so Sync saved it as a transfer by its sign.
   * The Crypto page asks the user to check it. Crypto accounts only.
   */
  uncategorized?: boolean
  /** Marks a TRANSFER_IN or TRANSFER_OUT that moves shares, not cash. Investment accounts only. */
  securityTransfer?: SecurityTransfer
  /**
   * For SELL transactions: IDs of the tax lots this sale was matched against.
   * Populated after lot matching is run.
   */
  matchedLotIds: string[]
}

/** What the user said about shares that a broker moved in with no cost. */
export interface SecurityTransfer {
  /**
   * The answer to "Are these the same shares?" (already counted from a purchase). Null before the answer.
   * False on a TRANSFER_OUT: the user said that the shares left.
   */
  sameShares: boolean | null
  /** Total USD cost of the shares. Null: the cost is missing. */
  costBasis: number | null
  /** Purchase date (YYYY-MM-DD). Null: the date of the transfer counts. */
  acquiredOn: string | null
}

export interface Position {
  id: string
  accountId: string
  symbol: string
  assetType: AssetType
  quantity: number
  /** Average cost of the shares whose cost is known. */
  avgCost: number
  /** Total cost of the shares whose cost is known. Missing: `avgCost` × `quantity` (utils/positionCost.ts). */
  costBasis?: number
  /** Shares whose cost is missing. They count in the value, not in the gain. */
  costMissingQuantity?: number
  currentPrice: number
  /** Date (YYYY-MM-DD) of `currentPrice`. Missing when no price was read. */
  pricedOn?: string
  /** quantity × currentPrice */
  marketValue: number
  /** Gain of the shares whose cost is known. */
  unrealizedGainLoss: number
  unrealizedGainLossPct: number
  /** Day's gain/loss (current price vs previous close). */
  dayGainLoss: number
  dayGainLossPct: number
  costBasisMethod: CostBasisMethod
  snapshotAt: string // ISO Date
}

export interface TaxLot {
  id: string
  accountId: string
  symbol: string
  /** Transaction ID of the buy/acquisition that opened this lot. */
  openingTransactionId: string
  acquiredDate: string // ISO 8601 date
  acquiredPrice: number
  originalQuantity: number
  /** Remaining open quantity (reduced by partial sells). */
  remainingQuantity: number
  /** acquiredPrice × remainingQuantity */
  costBasis: number
  /** Current market value based on last known price. */
  currentValue: number
  unrealizedGainLoss: number
  unrealizedGainLossPct: number
  /** Number of days held as of last calculation. */
  daysHeld: number
  isLongTerm: boolean // true if daysHeld >= 366
  isOpen: boolean
  /**
   * Wash sale flag. True if a substantially identical security was purchased
   * within 30 days before/after this lot's closing sale.
   */
  isWashSale: boolean
  /** Dollar amount of loss disallowed due to wash sale rules. */
  washSaleDisallowedLoss: number
  /** Adjusted cost basis after wash sale adjustment. */
  adjustedCostBasis: number
  /** The shares came from a security transfer with no cost: the lot has a value and no gain. */
  costMissing?: boolean
}

export enum TermType {
  SHORT_TERM = 'SHORT_TERM',
  LONG_TERM = 'LONG_TERM',
}
/**
 * Record of a closed (fully or partially sold) tax lot.
 * Created when a SELL transaction is matched against open lots.
 */
export interface ClosedLot {
  id: string
  accountId: string
  symbol: string
  openingLotId: string // FK → TaxLot.id
  openingTransactionId: string
  closingTransactionId: string
  acquiredDate: string // ISO 8601
  soldDate: string // ISO 8601
  quantity: number
  costBasis: number
  proceeds: number
  realizedGainLoss: number
  termType: TermType
  taxYear: number
  isWashSale: boolean
  washSaleDisallowedLoss: number
  /** The gain is unknown, so `realizedGainLoss` is 0. */
  costMissing?: boolean
  /** The part of the proceeds that is T-bill interest. It is income, not gain. */
  interest?: number
}

export interface IncomeRecord {
  id: string
  accountId: string
  transactionId: string // FK → Transaction.id
  date: string // ISO 8601
  symbol: string | null
  /**
   * Granular income sub-type. Mirrors a subset of TransactionType values
   * relevant to income.
   */
  incomeType: TransactionType.Dividend | TransactionType.Interest | CryptoIncomeType
  amount: number
  taxYear: number
}

export interface PricePoint {
  date: string // ISO 8601 format (YYYY-MM-DD)
  close: number
}

/** Current state of the vault / session lifecycle. */
export enum VaultStatus {
  /** No vault file selected yet. */
  LOCKED = 'LOCKED',
  /** Vault file selected, passphrase entry in progress. */
  UNLOCKING = 'UNLOCKING',
  /** Vault is decrypted and data is in memory. */
  UNLOCKED = 'UNLOCKED',
  /** Vault is actively being saved/re-encrypted. */
  SAVING = 'SAVING',
}

/** High-level result state for a sync or import operation. */
export enum SyncStatus {
  IDLE = 'IDLE',
  IN_PROGRESS = 'IN_PROGRESS',
  SUCCESS = 'SUCCESS',
  ERROR = 'ERROR',
  RATE_LIMITED = 'RATE_LIMITED',
}

/** OAuth token health reported by the Cloudflare Worker. */
export enum TokenStatus {
  VALID = 'VALID',
  EXPIRING_SOON = 'EXPIRING_SOON',
  EXPIRED = 'EXPIRED',
  NOT_CONNECTED = 'NOT_CONNECTED',
}

// ─────────────────────────────────────────────────────────────────────────────
// Derived / computed types (not persisted to vault, computed at runtime)
// ─────────────────────────────────────────────────────────────────────────────

/** Aggregated portfolio metrics used in the dashboard summary cards. */
export interface PortfolioSummary {
  totalMarketValue: number
  totalCostBasis: number
  totalUnrealizedGainLoss: number
  totalUnrealizedGainLossPct: number
  totalDayGainLoss: number
  totalDayGainLossPct: number
  totalCashBalance: number
  ytdRealizedGainLossShortTerm: number
  ytdRealizedGainLossLongTerm: number
  ytdRealizedGainLossTotal: number
  ytdIncomeTotal: number
  ytdDividends: number
  ytdInterest: number
}

/** Allocation slice used for the asset allocation chart. */
export interface AllocationSlice {
  assetType: AssetType
  label: string
  marketValue: number
  percentage: number
}

/** Annual tax summary for the Tax / Realized Gains view. */
export interface TaxYearSummary {
  taxYear: number
  shortTermGainLoss: number
  longTermGainLoss: number
  totalRealizedGainLoss: number
  dividends: number
  interest: number
  totalIncome: number
  washSaleDisallowedLosses: number
}

/** Portfolio value data point used for the line chart. */
export interface PortfolioValuePoint {
  date: string // ISO 8601
  totalValue: number
  dayGainLoss: number
}
