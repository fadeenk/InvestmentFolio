import { createPinia, setActivePinia } from 'pinia'
import { expect, it } from 'vitest'
import { ref } from 'vue'
import { useUpdateEntries } from '~/composables/useUpdateEntries'
import { useVaultStore } from '~/stores/vault.store'
import { VaultStatus } from '~/types/vault'
import type { VaultPayload } from '~/types/vault'
import { buildCashRows } from '~/utils/cashUpdate'
import { recalculateDerivedDataFromTransactions } from '~/utils/ledger'
import { deposit, stockAccount, stockPayload } from '../../helpers/stock'

const TODAY = '2026-12-30'

function broker(records: number[]): VaultPayload {
  const payload = stockPayload(
    records.map((amount) => deposit(amount, '2026-03-02')),
    { assets: [stockAccount('acc1', { cashReadings: [{ date: '2026-03-02', amount: 1000 }] })] },
  )
  recalculateDerivedDataFromTransactions(payload, TODAY)
  return payload
}

it('calculates the change of a cleared cash from the file as it is now, also when its rows stay the same', () => {
  setActivePinia(createPinia())
  const vault = useVaultStore()
  vault.payload = broker([300])
  vault.status = VaultStatus.UNLOCKED
  const rows = ref(buildCashRows(broker([300]), TODAY))
  const { change, hintFor } = useUpdateEntries(rows, ref({}), ref(TODAY), ref(new Set(['cash:acc1'])))
  expect(change.value).toBe(-700)
  expect(hintFor('cash:acc1')).toBe('= $300.00')

  vault.mutatePayload((payload) => payload.transactions.push(deposit(25, '2026-03-02')))
  expect(change.value).toBe(-675)
  expect(hintFor('cash:acc1')).toBe('= $325.00')

  vault.payload = broker([400])
  expect(change.value).toBe(-600)

  vault.lockVault()
  expect(change.value).toBe(0)
})
