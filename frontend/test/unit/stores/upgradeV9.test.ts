import { createPinia, setActivePinia } from 'pinia'
import { useDataStore } from '~/stores/data.store'
import { useVaultStore } from '~/stores/vault.store'
import { AssetType, CostBasisMethod } from '~/types/enums'
import { TermType, type ClosedLot, type IncomeRecord, type Position, type TaxLot, type Transaction, type VaultPayload } from '~/types/vault'
import { recalculateDerivedDataFromTransactions } from '~/utils/ledger'
import { SCHEMA_VERSION } from '~/utils/migrate'
import * as vaultUtils from '~/utils/vault'
import { cryptoAccount } from '../../helpers/crypto'
import { billBuy, billMatured, buy, deposit, sell, stockAccount, stockPayload, stockTx } from '../../helpers/stock'

/** A Position as schema version 8 saved it: no cost basis, and no date for the price. */
function oldPosition(partial: Partial<Position> & Pick<Position, 'symbol' | 'quantity' | 'avgCost' | 'currentPrice'>): Position {
  const marketValue = partial.quantity * partial.currentPrice
  return {
    id: `pos-acc1-${partial.symbol}`,
    accountId: 'acc1',
    assetType: AssetType.Stock,
    marketValue,
    unrealizedGainLoss: marketValue - partial.quantity * partial.avgCost,
    unrealizedGainLossPct: 0,
    dayGainLoss: 0,
    dayGainLossPct: 0,
    costBasisMethod: CostBasisMethod.FIFO,
    snapshotAt: '2026-06-10T18:00:00.000Z',
    ...partial,
  }
}

/** A lot as schema version 8 saved it: its value is its cost. */
function oldLot(tx: Transaction, remaining: number): TaxLot {
  const cost = remaining * tx.price
  return {
    id: `lot-${tx.id}`,
    accountId: tx.accountId,
    symbol: tx.symbol,
    openingTransactionId: tx.id,
    acquiredDate: tx.date,
    acquiredPrice: tx.price,
    originalQuantity: tx.quantity!,
    remainingQuantity: remaining,
    costBasis: cost,
    currentValue: cost,
    unrealizedGainLoss: 0,
    unrealizedGainLossPct: 0,
    daysHeld: 0,
    isLongTerm: false,
    isOpen: remaining > 0,
    isWashSale: false,
    washSaleDisallowedLoss: 0,
    adjustedCostBasis: cost,
  }
}

function oldClosedLot(opening: Transaction, closing: Transaction, realizedGainLoss: number): ClosedLot {
  return {
    id: `closed-0-${closing.id}`,
    accountId: opening.accountId,
    symbol: opening.symbol,
    openingLotId: `lot-${opening.id}`,
    openingTransactionId: opening.id,
    closingTransactionId: closing.id,
    acquiredDate: opening.date,
    soldDate: closing.date,
    quantity: closing.quantity!,
    costBasis: opening.quantity! * opening.price,
    proceeds: closing.quantity! * closing.price,
    realizedGainLoss,
    termType: TermType.SHORT_TERM,
    taxYear: 2026,
    isWashSale: false,
    washSaleDisallowedLoss: 0,
  }
}

/** A version 8 file with a transfer saved as a purchase at price 0, a partial sale and a matured T-bill. Made-up data only. */
function v8Payload(): VaultPayload {
  const cash = deposit(20_000, '2026-01-02')
  const shares = buy(10, 100, '2026-01-05')
  const part = sell(4, 150, '2026-02-05')
  const moved = buy(5, 0, '2026-03-05', { symbol: 'WXYZ', description: 'SAMPLE FUND' })
  const bill = billBuy(10_000, 0.97, '2026-01-06')
  const matured = billMatured(10_000, '2026-04-07')
  return stockPayload([cash, shares, part, moved, bill, matured], {
    schemaVersion: 8,
    assets: [
      stockAccount('acc1', {
        cashBalance: 19_900,
        currentBalance: 21_020,
        lastUpdatedAt: '2026-06-10T18:00:00.000Z',
        balanceHistory: [
          { date: '2026-06-09', balance: 21_000 },
          { date: '2026-06-10', balance: 21_020 },
        ],
      }),
    ],
    positions: [
      oldPosition({ symbol: 'ABCD', quantity: 6, avgCost: 100, currentPrice: 145, dayGainLoss: 12, dayGainLossPct: 1.4 }),
      oldPosition({ symbol: 'WXYZ', quantity: 5, avgCost: 0, currentPrice: 50, assetType: AssetType.Stock }),
    ],
    taxLots: [oldLot(shares, 6), oldLot(moved, 5), oldLot(bill, 0)],
    closedLots: [oldClosedLot(bill, matured, 300)],
  })
}

function clone(payload: VaultPayload): VaultPayload {
  return JSON.parse(JSON.stringify(payload)) as VaultPayload
}

async function open(payload: VaultPayload) {
  vi.spyOn(vaultUtils, 'parseVaultBuffer').mockReturnValue({
    iterations: 600_000,
    salt: new Uint8Array(32),
    iv: new Uint8Array(12),
    ciphertext: new ArrayBuffer(32),
  })
  vi.spyOn(vaultUtils, 'deriveKey').mockResolvedValue({} as CryptoKey)
  vi.spyOn(vaultUtils, 'decryptPayload').mockResolvedValue(clone(payload))
  const vault = useVaultStore()
  await vault.openVault(new File([new ArrayBuffer(86)], 'sample.iFolio'), 'passphrase')
  return vault.payload!
}

const shareCounts = (payload: VaultPayload) => Object.fromEntries(payload.positions.map((p) => [`${p.accountId} ${p.symbol}`, p.quantity]))

describe('opening a version 8 file', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
  })

  it('keeps every share count, balance and balance history', async () => {
    const before = v8Payload()
    const after = await open(before)

    expect(after.schemaVersion).toBe(SCHEMA_VERSION)
    expect(shareCounts(after)).toEqual(shareCounts(before))
    expect(after.assets[0]).toEqual(before.assets[0])
  })

  it('keeps the balances through the next calculation too', async () => {
    const after = await open(v8Payload())
    recalculateDerivedDataFromTransactions(after)

    expect(after.assets[0]).toMatchObject({ cashBalance: 19_900, currentBalance: 21_020 })
  })

  it('records the partial sale and moves the T-bill discount from gain to interest', async () => {
    const after = await open(v8Payload())

    expect(after.closedLots).toHaveLength(2)
    expect(after.closedLots.find((lot) => lot.symbol === 'ABCD')).toMatchObject({ quantity: 4, costBasis: 400, proceeds: 600, realizedGainLoss: 200 })
    expect(after.closedLots.find((lot) => lot.symbol !== 'ABCD')).toMatchObject({ realizedGainLoss: 0, interest: 300 })
    expect(after.dividends).toHaveLength(1)
    expect(after.dividends[0]).toMatchObject({ incomeType: 'Interest', amount: 300, taxYear: 2026 })
  })

  it('keeps the price and the day change, and gives open lots their value', async () => {
    const after = await open(v8Payload())

    expect(after.positions.find((p) => p.symbol === 'ABCD')).toMatchObject({ currentPrice: 145, marketValue: 870, dayGainLoss: 12, dayGainLossPct: 1.4 })
    expect(after.taxLots.find((lot) => lot.symbol === 'ABCD')).toMatchObject({ currentValue: 870, unrealizedGainLoss: 270 })
  })

  it('labels the shares with no cost and asks nothing when the account held none before', async () => {
    const after = await open(v8Payload())

    expect(after.positions.find((p) => p.symbol === 'WXYZ')).toMatchObject({ costMissingQuantity: 5, marketValue: 250, unrealizedGainLoss: 0 })
    expect(after.taxLots.find((lot) => lot.symbol === 'WXYZ')).toMatchObject({ costMissing: true, remainingQuantity: 5 })
    expect(useDataStore().transferChecks).toEqual([])
  })

  it('asks about shares that the account already held, and about shares that left', async () => {
    const file = v8Payload()
    file.transactions.push(buy(3, 0, '2026-05-05'), buy(-2, 0, '2026-05-06', { symbol: 'WXYZ' }))
    file.positions[0]!.quantity = 9
    file.positions[1]!.quantity = 7
    const after = await open(file)

    expect(shareCounts(after)).toEqual({ 'acc1 ABCD': 9, 'acc1 WXYZ': 7 })
    expect(useDataStore().transferChecks.map((check) => [check.kind, check.symbol, check.quantity])).toEqual([
      ['same-shares', 'ABCD', 3],
      ['left-account', 'WXYZ', 2],
    ])
  })

  it('keeps the records of an account whose share counts do not follow from its transactions', async () => {
    const file = v8Payload()
    file.positions[0]!.quantity = 60
    const after = await open(file)

    expect(shareCounts(after)).toEqual({ 'acc1 ABCD': 60, 'acc1 WXYZ': 5 })
    expect(after.closedLots).toEqual(file.closedLots)
    expect(after.taxLots).toEqual(file.taxLots)
    expect(after.dividends).toEqual([])
  })

  it('keeps income that has no transaction', async () => {
    const file = v8Payload()
    const income: IncomeRecord = {
      id: 'i1',
      accountId: 'acc1',
      transactionId: 'not-in-the-file',
      date: '2025-12-31',
      symbol: null,
      incomeType: 'Interest' as IncomeRecord['incomeType'],
      amount: 42,
      taxYear: 2025,
    }
    file.dividends = [income]
    const after = await open(file)

    expect(after.dividends).toEqual([income])
    expect(shareCounts(after)).toEqual(shareCounts(file))
  })

  it('keeps the Positions of an account that has no transactions, and of a crypto account', async () => {
    const file = v8Payload()
    file.assets.push(stockAccount('acc2'), cryptoAccount('w1'))
    file.positions.push(
      oldPosition({ id: 'p2', accountId: 'acc2', symbol: 'ABCD', quantity: 8, avgCost: 90, currentPrice: 145 }),
      oldPosition({ id: 'p3', accountId: 'w1', symbol: 'ETH', assetType: AssetType.Crypto, quantity: 2, avgCost: 1000, currentPrice: 2000 }),
    )
    const after = await open(file)

    expect(shareCounts(after)).toEqual(shareCounts(file))
    expect(after.positions.find((p) => p.id === 'p3')).toEqual(file.positions.find((p) => p.id === 'p3'))
  })

  it('opens a file whose records lack an import time and a description', async () => {
    const file = v8Payload()
    for (const date of ['2026-05-01', '2026-05-01']) {
      const { importedAt: _importedAt, description: _description, ...bare } = stockTx({ type: 'Dividend' as Transaction['type'], price: 5, date })
      file.transactions.push(bare as Transaction)
    }
    const after = await open(file)

    expect(after.dividends.filter((record) => record.amount === 5)).toHaveLength(2)
  })

  it('opens a file with a T-bill record that has no symbol', async () => {
    const file = v8Payload()
    const { symbol: _symbol, ...bare } = billMatured(500, '2026-05-01')
    file.transactions.push(bare as Transaction)
    const after = await open(file)

    expect(shareCounts(after)).toEqual(shareCounts(file))
    expect(after.dividends).toHaveLength(1)
  })

  it('opens a file that the ledger cannot read, with the records it had', async () => {
    const file = v8Payload()
    file.transactions.push({ ...buy(1, 1, '2026-05-01'), symbol: 5 as unknown as string })
    const after = await open(file)

    expect(after.schemaVersion).toBe(SCHEMA_VERSION)
    expect(after.closedLots).toEqual(file.closedLots)
    expect(shareCounts(after)).toEqual(shareCounts(file))
  })

  it('does not calculate a version 9 file again', async () => {
    const file = v8Payload()
    file.schemaVersion = 9
    const after = await open(file)

    expect(after.closedLots).toEqual(file.closedLots)
  })
})
