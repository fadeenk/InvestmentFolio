import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { openVault, vaultFile } from './vault'

function daysAgo(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() - days)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// A made-up file: a house and its mortgage, each with two typed values. Over the last 2 weeks Net worth rises by 30,000.
const payload = {
  schemaVersion: 6,
  owners: [{ id: 'o1', name: 'Me' }],
  assets: [{ id: 'house', kind: 'property', displayName: 'Sample house' }],
  debts: [{ id: 'loan', displayName: 'Sample mortgage', linkedAssetId: 'house' }],
  valuations: [
    { id: 'v1', itemId: 'house', date: daysAgo(20), value: 500000 },
    { id: 'v2', itemId: 'house', date: daysAgo(10), value: 520000 },
    { id: 'v3', itemId: 'loan', date: daysAgo(20), value: 300000 },
    { id: 'v4', itemId: 'loan', date: daysAgo(10), value: 290000 },
  ],
}

async function overflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
}

test('the Change strip shows what moved Net worth in the last 2 weeks', async ({ page }) => {
  await openVault(page, await vaultFile(payload))

  const strip = page.getByTestId('change-strip')
  await expect(strip).toBeVisible()
  await expect(strip).toContainText('$30,000.00')
  await expect(strip).toContainText('Sample house')
  await expect(strip).toContainText('Sample mortgage')
})

test('the user types a change, sees Net worth after it, and saves values and file in one move', async ({ page }) => {
  await openVault(page, await vaultFile(payload))
  await page.getByRole('link', { name: 'Update balances' }).first().click()
  await page.waitForURL('**/net-worth/update')

  const house = page.getByLabel('New value for Sample house')
  await house.fill('+10%')
  await expect(page.getByText('= $572,000.00')).toBeVisible()
  await expect(page.getByTestId('save-bar-text')).toContainText('+$52,000.00')

  // Enter moves to the next row and does not save.
  await house.press('Enter')
  await expect(page.getByLabel('New value for Sample mortgage')).toBeFocused()

  const download = page.waitForEvent('download')
  await page.getByTestId('save-update').click()
  await download
  await expect(page.getByTestId('save-success')).toBeVisible()
})

test('a value that is not a number blocks the save and is marked in its own row', async ({ page }) => {
  await openVault(page, await vaultFile(payload))
  await page.getByRole('link', { name: 'Update balances' }).first().click()
  await page.waitForURL('**/net-worth/update')

  await page.getByLabel('New value for Sample house').fill('lots')
  await expect(page.getByTestId('save-update')).toBeDisabled()
  await expect(page.getByLabel('New value for Sample house')).toHaveAttribute('aria-invalid', 'true')
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the Net worth page and the Update page do not scroll sideways, and the Save button stays on screen', async ({ page }) => {
    await openVault(page, await vaultFile(payload))
    await expect(page.getByTestId('change-strip')).toBeVisible()
    expect(await overflow(page)).toBeLessThanOrEqual(0)

    await page.getByRole('link', { name: 'Update balances' }).first().click()
    await page.waitForURL('**/net-worth/update')
    await page.getByLabel('New value for Sample house').fill('+10%')
    expect(await overflow(page)).toBeLessThanOrEqual(0)

    const button = await page.getByTestId('save-update').boundingBox()
    expect(button).not.toBeNull()
    expect(button!.x).toBeGreaterThanOrEqual(0)
    expect(button!.x + button!.width).toBeLessThanOrEqual(390)
    // The bottom tab bar is 56px high and covers the foot of the screen.
    expect(button!.y + button!.height).toBeLessThanOrEqual(844 - 56)
  })
})
