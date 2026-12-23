import { expect, test } from '@playwright/test'
import { goInApp, openVault, vaultFile } from './vault'

// Made-up income: one dividend in each year, and one staking reward in 2024.
function income(id: string, date: string, amount: number, incomeType = 'Dividend') {
  return { id, accountId: 'acct-1', transactionId: `tx-${id}`, date, symbol: 'ABCD', incomeType, amount, taxYear: Number(date.slice(0, 4)) }
}

const payload = {
  schemaVersion: 8,
  owners: [{ id: 'o1', name: 'Me' }],
  assets: [
    {
      id: 'acct-1',
      kind: 'investment',
      displayName: 'Sample brokerage',
      valuationMode: 'typed',
      closedOn: null,
      bank: 'OTHER',
      type: 'BROKERAGE',
      accountNumber: '0001',
    },
  ],
  dividends: [income('i1', '2026-03-10', 311), income('i2', '2025-05-12', 222), income('i3', '2024-07-14', 133), income('i4', '2024-07-20', 44, 'Staking')],
}

test('the year menu changes the year of the page', async ({ page }) => {
  await openVault(page, await vaultFile(payload as never))
  await goInApp(page, 'Income', '/income')
  const main = page.locator('main')
  await expect(main.getByText('Total income (2026)')).toBeVisible()

  const menu = page.getByLabel('Select tax year')
  await menu.click()
  await expect(page.getByRole('option')).toHaveText(['2026', '2025', '2024'])
  await page.getByRole('option', { name: '2024' }).click()

  await expect(menu).toContainText('2024')
  await expect(main.getByTestId('income-total')).toContainText('Total income (2024)')
  await expect(main.getByTestId('income-total')).toContainText('$177.00')
  await expect(main.getByTestId('income-crypto')).toContainText('$44.00')
  await expect(main.getByTestId('income-month-7')).toContainText('$177.00')

  // Every year with income keeps its own row, newest first.
  const years = main.getByTestId('income-years').locator('tbody tr')
  await expect(years).toHaveText([/^\s*2026.*\$311\.00/, /^\s*2025.*\$222\.00/, /^\s*2024.*\$177\.00/])
})
