import { defineStore } from 'pinia'
import { computed } from 'vue'
import { useVaultStore } from './vault.store'
import { AccountType, AssetKind, Bank, CRYPTO_INCOME_TYPES, TransactionType, ValuationMode } from '@/types/enums'
import type { CryptoIncomeType } from '@/types/enums'
import type { Account, CoinbaseConnection, EtherscanConnection, ExchangeConnection, Transaction, VaultPayload } from '@/types/vault'
import { accountsOf, cryptoAccountIds } from '@/utils/accounts'
import { computeCryptoLedger } from '@/utils/cryptoLedger'
import type { LedgerWarning } from '@/utils/cryptoLedger'
import { buildPriceLookup } from '@/utils/cryptoPrices'
import type { PriceInfo } from '@/utils/cryptoPrices'
import { buildCryptoReport, cryptoTaxYears } from '@/utils/cryptoReport'
import type { CryptoTaxReport } from '@/utils/cryptoReport'
import { applyMarketPrices } from '@/utils/cryptoTransactions'
import { randomUUID } from '@/utils/crypto'
import { recalculateCryptoRecords } from '@/utils/ledger'

/** Two linked transfer legs, as the Crypto page lists them. */
export interface TransferPair {
  linkId: string
  date: string
  symbol: string
  /** The coin that arrived. It differs from `symbol` for a coin migration (MATIC to POL). */
  toSymbol: string
  quantity: number
  /** The quantity that arrived. A migration can change it by a ratio (1 MKR is 24,000 SKY). */
  toQuantity: number
  fromName: string
  toName: string
}

/** A synced record that the source did not categorize, as the Crypto page lists it. */
export interface UncategorizedRecord {
  id: string
  externalId: string | null
  date: string
  symbol: string
  quantity: number
  type: TransactionType
  accountName: string
  description: string
}

/** What the user can make an uncategorized record: income of one kind, or a transfer as Sync saved it. */
export type RecordCategory = CryptoIncomeType | 'transfer'

/** An uncategorized record that the user already checked. It can be changed again. */
export interface CheckedRecord extends UncategorizedRecord {
  category: RecordCategory
}

function isIncomeType(type: string): type is CryptoIncomeType {
  return (CRYPTO_INCOME_TYPES as readonly string[]).includes(type)
}

export interface CoinRow {
  symbol: string
  quantity: number
  marketValue: number
  costBasis: number
  price: PriceInfo
}

export interface NewCoinbaseConnection {
  accountId: string
  keyName: string
  privateKey: string
  startDate?: string | null
}

export interface NewEtherscanConnection {
  accountId: string
  apiKey: string
  address: string
  chainId?: number
  startDate?: string | null
}

const ETHEREUM_ADDRESS = /^0x[0-9a-fA-F]{40}$/
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** An empty text means "no start date". */
function parseStartDate(value: string | null | undefined): string | null {
  const text = (value ?? '').trim()
  if (!text) return null
  if (!ISO_DATE.test(text)) throw new Error('The start date must look like YYYY-MM-DD.')
  return text
}

function requireText(value: string, message: string): string {
  const trimmed = value.trim()
  if (!trimmed) throw new Error(message)
  return trimmed
}

export const useCryptoStore = defineStore('crypto', () => {
  const vault = useVaultStore()

  const accounts = computed<Account[]>(() => accountsOf(vault.payload).filter((a) => a.kind === AssetKind.Crypto))
  const connections = computed<ExchangeConnection[]>(() => vault.payload?.exchangeConnections ?? [])

  const coins = computed<CoinRow[]>(() => {
    const p = vault.payload
    if (!p) return []
    const ids = cryptoAccountIds(p)
    const lookup = buildPriceLookup(p)
    const bySymbol = new Map<string, CoinRow>()
    for (const position of p.positions) {
      if (!ids.has(position.accountId)) continue
      const row = bySymbol.get(position.symbol) ?? { symbol: position.symbol, quantity: 0, marketValue: 0, costBasis: 0, price: lookup.info(position.symbol) }
      row.quantity += position.quantity
      row.marketValue += position.marketValue
      row.costBasis += position.avgCost * position.quantity
      bySymbol.set(position.symbol, row)
    }
    return [...bySymbol.values()].sort((a, b) => b.marketValue - a.marketValue)
  })

  const transferPairs = computed<TransferPair[]>(() => {
    const p = vault.payload
    if (!p) return []
    const ids = cryptoAccountIds(p)
    const names = new Map(p.assets.map((a) => [a.id, a.displayName]))
    const legs = new Map<string, { out?: Transaction; in?: Transaction }>()
    for (const tx of p.transactions) {
      if (!tx.linkId || !ids.has(tx.accountId)) continue
      if (tx.type !== TransactionType.TRANSFER_OUT && tx.type !== TransactionType.TRANSFER_IN) continue
      const pair = legs.get(tx.linkId) ?? {}
      if (tx.type === TransactionType.TRANSFER_OUT) pair.out ??= tx
      else pair.in ??= tx
      legs.set(tx.linkId, pair)
    }
    const pairs: TransferPair[] = []
    for (const [linkId, pair] of legs) {
      if (!pair.out || !pair.in) continue
      pairs.push({
        linkId,
        date: pair.out.date.slice(0, 10),
        symbol: pair.out.symbol.toUpperCase(),
        toSymbol: pair.in.symbol.toUpperCase(),
        quantity: Math.abs(pair.out.quantity ?? 0),
        toQuantity: Math.abs(pair.in.quantity ?? 0),
        fromName: names.get(pair.out.accountId) ?? 'Unknown',
        toName: names.get(pair.in.accountId) ?? 'Unknown',
      })
    }
    return pairs.sort((a, b) => b.date.localeCompare(a.date))
  })

  /** Records with `uncategorized` set to `pending`, newest first. */
  function recordsMarked(pending: boolean): UncategorizedRecord[] {
    const p = vault.payload
    if (!p) return []
    const ids = cryptoAccountIds(p)
    const names = new Map(p.assets.map((a) => [a.id, a.displayName]))
    return p.transactions
      .filter((tx) => tx.uncategorized === pending && ids.has(tx.accountId))
      .map((tx) => ({
        id: tx.id,
        externalId: tx.externalId,
        date: tx.date,
        symbol: tx.symbol.toUpperCase(),
        quantity: Math.abs(tx.quantity ?? 0),
        type: tx.type,
        accountName: names.get(tx.accountId) ?? 'Unknown',
        description: tx.description,
      }))
      .sort((a, b) => b.date.localeCompare(a.date))
  }

  const uncategorizedRecords = computed<UncategorizedRecord[]>(() => recordsMarked(true))
  const checkedRecords = computed<CheckedRecord[]>(() =>
    recordsMarked(false).map((record) => ({ ...record, category: isIncomeType(record.type) ? record.type : 'transfer' })),
  )

  const warnings = computed<LedgerWarning[]>(() => (vault.payload ? computeCryptoLedger(vault.payload).warnings : []))
  const taxYears = computed<number[]>(() => (vault.payload ? cryptoTaxYears(vault.payload) : []))

  function reportFor(year: number): CryptoTaxReport | null {
    return vault.payload ? buildCryptoReport(vault.payload, year) : null
  }

  // ── Accounts and connections ───────────────────────────────────────────────

  function addAccount(displayName: string, ownerId?: string): string {
    const name = requireText(displayName, 'Name is required.')
    const id = randomUUID()
    vault.mutatePayload((p) => {
      const owner = ownerId ?? p.owners[0]?.id ?? ''
      if (!p.owners.some((o) => o.id === owner)) throw new Error('Owner not found.')
      const account: Account = {
        id,
        kind: AssetKind.Crypto,
        displayName: name,
        ownerId: owner,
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
        lastUpdatedAt: new Date().toISOString(),
      }
      p.assets.push(account)
    })
    return id
  }

  function assertCryptoAccount(p: VaultPayload, accountId: string): void {
    if (!cryptoAccountIds(p).has(accountId)) throw new Error('Choose a crypto account.')
  }

  function addCoinbaseConnection(input: NewCoinbaseConnection): string {
    const keyName = requireText(input.keyName, 'The key name is required.')
    const privateKey = requireText(input.privateKey, 'The private key is required.')
    const startDate = parseStartDate(input.startDate)
    const id = randomUUID()
    vault.mutatePayload((p) => {
      assertCryptoAccount(p, input.accountId)
      const connection: CoinbaseConnection = { id, provider: 'coinbase', accountId: input.accountId, lastSyncedAt: null, startDate, keyName, privateKey }
      p.exchangeConnections.push(connection)
    })
    return id
  }

  function addEtherscanConnection(input: NewEtherscanConnection): string {
    const apiKey = requireText(input.apiKey, 'The Etherscan API key is required.')
    const address = requireText(input.address, 'The address is required.')
    if (!ETHEREUM_ADDRESS.test(address)) throw new Error('The address must look like 0x followed by 40 hex characters.')
    const startDate = parseStartDate(input.startDate)
    const id = randomUUID()
    vault.mutatePayload((p) => {
      assertCryptoAccount(p, input.accountId)
      const connection: EtherscanConnection = {
        id,
        provider: 'etherscan',
        accountId: input.accountId,
        lastSyncedAt: null,
        startDate,
        apiKey,
        address,
        chainId: input.chainId ?? 1,
        lastBlock: 0,
      }
      p.exchangeConnections.push(connection)
    })
    return id
  }

  function removeConnection(id: string): void {
    vault.mutatePayload((p) => {
      p.exchangeConnections = p.exchangeConnections.filter((c) => c.id !== id)
    })
  }

  function setWorthless(symbol: string, worthless: boolean): void {
    const coin = symbol.trim().toUpperCase()
    vault.mutatePayload((p) => {
      const rest = p.worthlessCoins.filter((c) => c !== coin)
      p.worthlessCoins = worthless ? [...rest, coin] : rest
      recalculateCryptoRecords(p)
    })
  }

  /**
   * Undo a pair of transfer legs (for example a wrong match made by Sync). Each leg then stands alone: a
   * transfer out removes its lots with no gain, and a transfer in is a purchase. Sync does not pair them again.
   */
  function unlinkTransfer(linkId: string): void {
    vault.mutatePayload((p) => {
      for (const tx of p.transactions) {
        if (tx.linkId === linkId) tx.linkId = `unlinked:${tx.id}`
      }
      recalculateCryptoRecords(p)
    })
  }

  /**
   * Settle an uncategorized record, or change a checked one again. `transfer` makes it a transfer as Sync saved it
   * (income goes back to coins that arrived; a link undone for income stays undone). An income type makes coins
   * that arrived income at the Yahoo price of the day (else the record's own price); a link to another leg is undone first.
   */
  function categorizeRecord(transactionId: string, category: RecordCategory): void {
    vault.mutatePayload((p) => {
      const tx = p.transactions.find((t) => t.id === transactionId && typeof t.uncategorized === 'boolean')
      if (!tx) throw new Error('Record not found.')
      if (category === 'transfer') {
        if (isIncomeType(tx.type)) tx.type = TransactionType.TRANSFER_IN
      } else {
        if (!isIncomeType(category)) throw new Error('Choose Staking, Earn, Mining or Airdrop.')
        if (tx.type !== TransactionType.TRANSFER_IN && !isIncomeType(tx.type)) throw new Error('Only coins that arrived can be income.')
        if (tx.linkId) {
          for (const other of p.transactions) {
            if (other.id !== tx.id && other.linkId === tx.linkId) other.linkId = `unlinked:${other.id}`
          }
          tx.linkId = `unlinked:${tx.id}`
        }
        tx.type = category
        applyMarketPrices([tx], buildPriceLookup(p))
      }
      tx.uncategorized = false
      recalculateCryptoRecords(p)
    })
  }

  return {
    accounts,
    connections,
    coins,
    warnings,
    transferPairs,
    taxYears,
    reportFor,
    addAccount,
    addCoinbaseConnection,
    addEtherscanConnection,
    removeConnection,
    setWorthless,
    unlinkTransfer,
    uncategorizedRecords,
    checkedRecords,
    categorizeRecord,
  }
})
