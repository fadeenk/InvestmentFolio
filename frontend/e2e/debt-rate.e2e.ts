import { expect, test } from '@playwright/test'
import { openVault, vaultFile } from './vault'

// A made-up version 5 file: the app upgrades it on open, and the Debt starts with no rate.
const payload = {
  schemaVersion: 5,
  owners: [{ id: 'o1', name: 'Me' }],
  assets: [{ id: 'house', kind: 'property', displayName: 'Sample house' }],
  debts: [{ id: 'loan', displayName: 'Sample mortgage (sample lender)', linkedAssetId: 'house' }],
  valuations: [
    { id: 'v1', itemId: 'house', date: '2024-01-01', value: 500000 },
    { id: 'v2', itemId: 'loan', date: '2024-01-01', value: 300000 },
  ],
}

test('the user types an interest rate on the Edit form of a Debt', async ({ page }) => {
  await openVault(page, await vaultFile(payload))

  const rate = page.getByTestId('debt-rate')
  await expect(rate).toHaveText('')

  await page.getByRole('button', { name: 'Edit Sample mortgage (sample lender)' }).click()
  await page.getByLabel('Interest rate percent').fill('2.625')
  await page.getByRole('button', { name: 'Save changes' }).click()

  await expect(rate).toHaveText('2.625%')
})
