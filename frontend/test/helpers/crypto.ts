import {
  AccountType,
  AssetKind,
  AssetType,
  Bank,
  CostBasisMethod,
  DateFormat,
  ImportSource,
  Theme,
  TimeRange,
  TransactionType,
  ValuationMode,
} from '~/types/enums'
import type { Account, Transaction, VaultPayload } from '~/types/vault'

export function cryptoAccount(id: string, name = `Sample wallet ${id}`): Account {
  return {
    id,
    kind: AssetKind.Crypto,
    displayName: name,
    ownerId: 'o1',
    sharePct: 100,
    investable: true,
    valuationMode: ValuationMode.Calculated,
    currency: 'USD',
    closedOn: null,
    notes: '',
    bank: Bank.OTHER,
    type: AccountType.BROKERAGE,
    accountNumber: '',
    currentBalance: 0,
    cashBalance: 0,
    lastUpdatedAt: '2024-01-01T00:00:00.000Z',
  }
}

let counter = 0

/** A crypto transaction. `price` is USD per coin. The date is a local date-time. */
export function cryptoTx(partial: Partial<Transaction> & Pick<Transaction, 'accountId' | 'type' | 'symbol' | 'quantity' | 'price' | 'date'>): Transaction {
  counter++
  return {
    id: `tx-${counter}`,
    externalId: null,
    description: '',
    assetType: AssetType.Crypto,
    fees: 0,
    importSource: ImportSource.MANUAL,
    importedAt: '2024-01-01T00:00:00.000Z',
    notes: null,
    matchedLotIds: [],
    linkId: null,
    ...partial,
  }
}

export function cryptoPayload(overrides: Partial<VaultPayload> = {}): VaultPayload {
  return {
    schemaVersion: 5,
    createdAt: '2023-01-01T00:00:00.000Z',
    lastSyncedAt: null,
    owners: [{ id: 'o1', name: 'Me' }],
    assets: [cryptoAccount('w1'), cryptoAccount('w2')],
    debts: [],
    valuations: [],
    transactions: [],
    positions: [],
    taxLots: [],
    closedLots: [],
    dividends: [],
    priceHistory: {},
    lastSyncSummary: null,
    afterTaxSettings: { longTermRatePct: 15, shortTermRatePct: 24, incomeRatePct: 22, propertySaleCostPct: 8 },
    reminderDays: { property: 90, vehicle: 180, 'private-investment': 180, 'lent-out': 90 },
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
    ...overrides,
  }
}

export const BUY = TransactionType.Buy
export const SELL = TransactionType.Sell
export const OUT = TransactionType.TRANSFER_OUT
export const IN = TransactionType.TRANSFER_IN
