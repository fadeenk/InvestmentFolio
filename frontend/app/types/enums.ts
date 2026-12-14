/** The financial institution that owns the account. Determines sync strategy. */
export enum Bank {
  SCHWAB = 'SCHWAB',
  OPTUM = 'OPTUM',
  VESTWELL = 'VESTWELL',
  OTHER = 'OTHER',
}

/** The tax / functional type of the account. */
export enum AccountType {
  BROKERAGE = 'BROKERAGE',
  ROTH = 'ROTH',
  TRADITIONAL = 'TRADITIONAL',
  TRADITIONAL401K = 'TRADITIONAL 401K',
  Roth401K = '401K ROTH',
  HSA = 'HSA',
  CASH = 'CASH ONLY',
}

/**
 * Canonical iFolio transaction types — a normalised superset of all incoming
 * sources (CSV imports and manual entry).
 */
export enum TransactionType {
  Buy = 'Buy',
  Sell = 'Sell',
  Dividend = 'Dividend',
  Interest = 'Interest',
  Split = 'Split',
  DEPOSIT = 'DEPOSIT',
  WITHDRAWAL = 'WITHDRAWAL',
  TRANSFER_IN = 'TRANSFER_IN',
  TRANSFER_OUT = 'TRANSFER_OUT',
  Journal = 'Journal', // For manual adjustments that don't fit other categories
  // Crypto income: taxable at the USD value that day, and each one starts a tax lot.
  Staking = 'Staking',
  Earn = 'Earn',
  Airdrop = 'Airdrop',
  Mining = 'Mining',
}

/** The transaction types that are crypto income. */
export const CRYPTO_INCOME_TYPES = [TransactionType.Staking, TransactionType.Earn, TransactionType.Airdrop, TransactionType.Mining] as const
export type CryptoIncomeType = (typeof CRYPTO_INCOME_TYPES)[number]

/** Where a transaction record originated. */
export enum ImportSource {
  CSV_IMPORT = 'CSV_IMPORT',
  MANUAL = 'MANUAL',
  COINBASE_SYNC = 'COINBASE_SYNC',
  ETHERSCAN_SYNC = 'ETHERSCAN_SYNC',
}

/** Broad asset class used for allocation charting. */
export enum AssetType {
  Stock = 'Stock',
  Bond = 'Bond',
  ETF = 'ETF',
  MutualFund = 'Mutual Fund',
  Cash = 'Cash',
  CashEquivalent = 'Cash Equivalent',
  Crypto = 'Crypto',
}

/** Cost basis accounting method applied per account. */
export enum CostBasisMethod {
  FIFO = 'FIFO',
  LIFO = 'LIFO',
  SpecificLot = 'SpecificLot',
  AverageCost = 'AverageCost',
}

// ---------------------------------------------------------------------------
// UI / Display preferences
// ---------------------------------------------------------------------------

export enum Theme {
  LIGHT = 'light',
  DARK = 'dark',
  SYSTEM = 'system',
}

export enum DateFormat {
  MM_DD_YYYY = 'MM/DD/YYYY',
  DD_MM_YYYY = 'DD/MM/YYYY',
  YYYY_MM_DD = 'YYYY-MM-DD',
}

/** Time-range options used throughout the dashboard. */
export enum TimeRange {
  ONE_DAY = '1D',
  ONE_WEEK = '1W',
  ONE_MONTH = '1M',
  THREE_MONTHS = '3M',
  YTD = 'YTD',
  ONE_YEAR = '1Y',
  ALL = 'ALL',
}

// ---------------------------------------------------------------------------
// Net worth
// ---------------------------------------------------------------------------

/** What an Asset is. The first three kinds are "account" kinds: they hold transactions and Positions. */
export enum AssetKind {
  Investment = 'investment',
  Cash = 'cash',
  Crypto = 'crypto',
  Property = 'property',
  Vehicle = 'vehicle',
  PreciousMetals = 'precious-metals',
  PrivateInvestment = 'private-investment',
  LentOut = 'lent-out',
  UnvestedStock = 'unvested-stock',
}

/** The insurance that covers an account if its institution fails. */
export enum Coverage {
  Fdic = 'fdic',
  Sipc = 'sipc',
  None = 'none',
}

/** Where an Asset's value comes from: dated typed Valuations, or calculated from Positions and prices. */
export enum ValuationMode {
  Typed = 'typed',
  Calculated = 'calculated',
}

// ---------------------------------------------------------------------------
// Precious metals
// ---------------------------------------------------------------------------

/** The metals the app prices from Yahoo. */
export enum Metal {
  Gold = 'gold',
  Silver = 'silver',
}

export enum WeightUnit {
  TroyOunce = 'troy-oz',
  Gram = 'gram',
}

// ---------------------------------------------------------------------------
// Breakdowns
// ---------------------------------------------------------------------------

/** The asset class breakdown. `Other` holds vehicles and jewelry; `Unclassified` holds value with no data yet. */
export enum AllocationClass {
  UsStocks = 'us-stocks',
  IntlStocks = 'intl-stocks',
  Bonds = 'bonds',
  Cash = 'cash',
  RealEstate = 'real-estate',
  Crypto = 'crypto',
  PrivateCompanies = 'private-companies',
  Commodities = 'commodities',
  Other = 'other',
  Unclassified = 'unclassified',
}

/** Where a stock is based. International stocks are `Developed` or `Emerging`. */
export enum Region {
  Us = 'us',
  Developed = 'developed',
  Emerging = 'emerging',
}

export enum CompanySize {
  Large = 'large',
  Mid = 'mid',
  Small = 'small',
}

/** The 11 standard sectors. The values match Yahoo's sector weights (with `real_estate` for Yahoo's `realestate`). */
export enum Sector {
  Technology = 'technology',
  Healthcare = 'healthcare',
  FinancialServices = 'financial_services',
  ConsumerCyclical = 'consumer_cyclical',
  ConsumerDefensive = 'consumer_defensive',
  Industrials = 'industrials',
  Energy = 'energy',
  Utilities = 'utilities',
  RealEstate = 'real_estate',
  BasicMaterials = 'basic_materials',
  CommunicationServices = 'communication_services',
}

export enum TaxTreatment {
  Taxable = 'taxable',
  TaxDeferred = 'tax-deferred',
  TaxFree = 'tax-free',
  Hsa = 'hsa',
}

export enum Liquidity {
  CashNow = 'cash-now',
  CashWithinMonth = 'cash-within-month',
  Locked = 'locked',
  HardToSell = 'hard-to-sell',
}
