import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useDataStore } from '~/stores/data.store'
import { useVaultStore } from '~/stores/vault.store'
import { AssetType, TransactionType } from '~/types/enums'
import { VaultStatus } from '~/types/vault'
import type { Account } from '~/types/vault'
import { recalculateDerivedDataFromTransactions } from '~/utils/ledger'
import { billBuy, billMatured, deposit, stockPayload } from '../../helpers/stock'

describe('data store: the balance history after an edit', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it.each([AssetType.CashEquivalent, AssetType.Bond])('keeps the value of a redeemed T-bill when another record changes (sale recorded as %s)', (assetType) => {
    const other = deposit(500, '2026-06-03')
    const vault = useVaultStore()
    vault.payload = stockPayload([deposit(1000, '2026-01-02'), billBuy(1000, 0.98, '2026-05-20'), billMatured(1000, '2026-06-08', { assetType }), other])
    recalculateDerivedDataFromTransactions(vault.payload)
    vault.status = VaultStatus.UNLOCKED
    const data = useDataStore()
    const balances = () => (vault.payload!.assets[0] as Account).balanceHistory!.slice(0, 6).map((point) => point.balance)

    data.updateTransaction(other.id, { price: 600 })
    expect(balances()).toEqual([1020, 1020, 1620, 1620, 1620, 1620])

    const added = data.addManual({ ...deposit(50, '2026-06-02'), type: TransactionType.DEPOSIT })
    expect(balances()).toEqual([1020, 1070, 1670, 1670, 1670, 1670])

    data.deleteTransaction(added)
    expect(balances()).toEqual([1020, 1020, 1620, 1620, 1620, 1620])
  })
})
