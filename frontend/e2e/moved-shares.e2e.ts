import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { goInApp, openVault, vaultFile } from './vault'

// Made-up file from a build before schema version 9: 10 shares bought, then the same 10 moved by the broker and saved as a purchase at price 0.
function purchase(id: string, date: string, price: number) {
  return {
    id,
    externalId: null,
    accountId: 'acct-1',
    type: 'Buy',
    assetType: 'Stock',
    symbol: 'ABCD',
    description: 'SAMPLE COMPANY',
    quantity: 10,
    price,
    date,
    fees: 0,
    importSource: 'CSV_IMPORT',
    importedAt: '2026-03-06T10:00:00.000Z',
    notes: null,
    matchedLotIds: [],
  }
}

const payload = {
  schemaVersion: 8,
  owners: [{ id: 'o1', name: 'Me' }],
  assets: [
    {
      id: 'acct-1',
      kind: 'investment',
      displayName: 'Sample brokerage',
      closedOn: null,
      bank: 'SCHWAB',
      type: 'BROKERAGE',
      accountNumber: '0001',
      cashBalance: -1000,
      currentBalance: 1400,
    },
  ],
  transactions: [purchase('bought', '2026-03-02', 100), purchase('moved', '2026-03-05', 0)],
  positions: [
    {
      id: 'pos-1',
      accountId: 'acct-1',
      symbol: 'ABCD',
      assetType: 'Stock',
      quantity: 20,
      avgCost: 50,
      currentPrice: 120,
      marketValue: 2400,
      unrealizedGainLoss: 1400,
      unrealizedGainLossPct: 140,
      dayGainLoss: 0,
      dayGainLossPct: 0,
      costBasisMethod: 'FIFO',
      snapshotAt: '2026-03-06T10:00:00.000Z',
    },
  ],
}

/** Text of each element in the list that ends past the right edge of the page. */
async function pastTheEdge(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const edge = document.documentElement.clientWidth
    return [...document.querySelectorAll('[data-testid="check-records"] *')]
      .filter((el) => el.getBoundingClientRect().right > edge + 0.5)
      .map((el) => el.textContent?.trim() ?? '')
  })
}

test('a file with moved shares asks about them on Positions', async ({ page }) => {
  await openVault(page, await vaultFile(payload as never))

  await goInApp(page, 'Investments', '/dashboard')
  await expect(page.getByTestId('accounts-table')).toContainText('Includes purchases that have not settled')

  await goInApp(page, 'Positions', '/positions')
  const main = page.locator('main')
  const row = main.locator('tr', { hasText: 'ABCD' }).first()
  const checks = main.getByTestId('check-records')
  await expect(row).toContainText('20')
  await expect(row).toContainText('Cost missing for 10 shares')
  await expect(checks).toContainText('Are these the same shares?')

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(checks.getByRole('button', { name: /^Yes/ })).toBeVisible()
  expect(await pastTheEdge(page)).toEqual([])
  await page.setViewportSize({ width: 1280, height: 800 })

  await row.getByRole('button', { name: 'Show' }).click()
  await main.getByRole('button', { name: 'Add cost' }).click()
  await main.getByLabel('Total cost (USD)').fill('800')
  await main.getByLabel('Purchase date').fill('2020-01-15')
  await main.getByRole('button', { name: 'Save cost' }).click()
  await expect(row).not.toContainText('Cost missing')
  await expect(row).toContainText('$90.00')

  await checks.getByRole('button', { name: /^Yes/ }).click()
  await expect(checks).toBeHidden()
  await expect(row).toContainText('$1,200.00')
  await expect(main.getByTestId('answered-records')).toContainText('Answered records (1)')
})
