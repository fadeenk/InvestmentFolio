import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it } from 'vitest'
import { useDataStore } from '~/stores/data.store'
import { useVaultStore } from '~/stores/vault.store'
import { TransactionType } from '~/types/enums'
import { VaultStatus } from '~/types/vault'
import type { Account, Transaction } from '~/types/vault'
import { newRows } from '~/utils/importMatch'
import { recalculateDerivedDataFromTransactions } from '~/utils/ledger'
import { buy, deposit, sell, sharesIn, sharesOut, stockPayload } from '../../helpers/stock'

function open(transactions: Transaction[]) {
  setActivePinia(createPinia())
  const vault = useVaultStore()
  vault.payload = stockPayload(transactions)
  recalculateDerivedDataFromTransactions(vault.payload)
  vault.status = VaultStatus.UNLOCKED
  return { vault, data: useDataStore() }
}

const quantityOf = (vault: ReturnType<typeof useVaultStore>) => vault.payload!.positions[0]!.quantity

describe('data store: security transfers', () => {
  it('takes the shares out of the count after yes, and puts them back when the answer changes', () => {
    const transfer = sharesIn(10, '2026-02-05')
    const { vault, data } = open([buy(10, 100, '2026-01-05'), transfer])
    expect(data.transferChecks.map((c) => c.transactionId)).toEqual([transfer.id])

    data.answerSameShares(transfer.id, true)

    expect(quantityOf(vault)).toBe(10)
    expect(data.transferChecks).toEqual([])
    expect(data.answeredTransfers).toEqual([
      { transactionId: transfer.id, accountId: 'acc1', symbol: 'ABCD', date: '2026-02-05', quantity: 10, answer: 'same-shares' },
    ])
    expect(vault.isDirty).toBe(true)

    data.answerSameShares(transfer.id, null)

    expect(quantityOf(vault)).toBe(20)
    expect(data.transferChecks).toHaveLength(1)
    expect(data.answeredTransfers).toEqual([])
  })

  it('moves shares out when the user says that they left', () => {
    const transfer = sharesIn(-4, '2026-02-05')
    const { vault, data } = open([buy(10, 100, '2026-01-05'), transfer])

    data.confirmSharesLeft(transfer.id)

    expect(quantityOf(vault)).toBe(6)
    expect(data.transferChecks).toEqual([])
    expect(vault.payload!.transactions[1]).toMatchObject({ type: TransactionType.TRANSFER_OUT, quantity: -4 })
  })

  it('takes back the answer that shares left, and asks again', () => {
    const transfer = sharesIn(-4, '2026-02-05')
    const { vault, data } = open([buy(10, 100, '2026-01-05'), transfer, sharesOut(1, '2026-02-06')])
    data.confirmSharesLeft(transfer.id)
    expect(data.answeredTransfers.map((t) => [t.transactionId, t.answer])).toEqual([[transfer.id, 'left-account']])

    data.answerSameShares(transfer.id, null)

    expect(quantityOf(vault)).toBe(13)
    expect(data.transferChecks.map((c) => c.kind)).toEqual(['left-account'])
    expect(data.answeredTransfers).toEqual([])
  })

  it('moves cash the right way when the user makes a transfer of a row that an older build saved as a Buy', () => {
    const row = buy(0, -500, '2026-02-05', { symbol: '', quantity: null })
    const { vault, data } = open([deposit(2000, '2026-01-05'), row])
    const cash = () => (vault.payload!.assets[0] as Account).cashBalance
    expect(cash()).toBe(2500)

    data.updateTransaction(row.id, { type: TransactionType.TRANSFER_OUT, price: -500 })

    expect(cash()).toBe(1500)
    expect(newRows(vault.payload!.transactions, [{ ...row, type: TransactionType.TRANSFER_OUT, price: 500 }])).toEqual([])
  })

  it('lists the year of a typed purchase date, and not the year before', () => {
    const transfer = sharesIn(10, '2026-02-05')
    const { data } = open([transfer])
    data.setTransferCost(transfer.id, 900, '2024-01-01')

    expect(data.availableTaxYears).toEqual([2024])
  })

  it('saves a typed cost and purchase date, and takes them away again', () => {
    const transfer = sharesIn(10, '2026-02-05')
    const { vault, data } = open([transfer, sell(4, 120, '2026-03-05')])
    expect(vault.payload!.closedLots[0]).toMatchObject({ costMissing: true, realizedGainLoss: 0 })

    data.setTransferCost(transfer.id, 900, '2020-03-01')

    expect(vault.payload!.closedLots[0]).toMatchObject({ costBasis: 360, realizedGainLoss: 120, acquiredDate: '2020-03-01' })
    expect(vault.payload!.transactions[0]!.securityTransfer).toEqual({ sameShares: null, costBasis: 900, acquiredOn: '2020-03-01' })

    data.setTransferCost(transfer.id, null, null)

    expect(vault.payload!.closedLots[0]).toMatchObject({ costMissing: true, realizedGainLoss: 0 })
  })

  it('refuses a cost below 0, a purchase date after the transfer, and a record that is no transfer', () => {
    const transfer = sharesIn(10, '2026-02-05')
    const purchase = buy(10, 100, '2026-01-05')
    const { data } = open([purchase, transfer])

    expect(() => data.setTransferCost(transfer.id, -1, null)).toThrow('0 or more')
    expect(() => data.setTransferCost(transfer.id, 100, '2026-02-06')).toThrow('on or before')
    expect(() => data.setTransferCost(transfer.id, 100, 'soon')).toThrow('date')
    expect(() => data.setTransferCost(purchase.id, 100, null)).toThrow('not found')
    expect(() => data.answerSameShares(purchase.id, true)).toThrow('not found')
  })

  it('keeps the shares in the balance history until the answer', () => {
    const transfer = sharesIn(10, '2026-02-05')
    const { vault, data } = open([buy(10, 0, '2026-01-05'), transfer])
    vault.payload!.priceHistory = { ABCD: [{ date: '2026-06-01', close: 10 }] }
    const last = () => (vault.accounts[0]!.balanceHistory ?? []).at(-1)?.balance

    data.answerSameShares(transfer.id, false)
    expect(last()).toBe(200)

    data.answerSameShares(transfer.id, true)
    expect(last()).toBe(100)
  })
})
