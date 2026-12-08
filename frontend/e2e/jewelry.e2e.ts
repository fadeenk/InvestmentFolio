import { expect, test } from '@playwright/test'
import { openVault, vaultFile } from './vault'

// A made-up file with one piece of jewelry and a saved gold price (3110.34768 per troy ounce is 100 per gram of pure gold).
const today = new Date().toISOString().slice(0, 10)
const payload = {
  schemaVersion: 6,
  owners: [{ id: 'o1', name: 'Me' }],
  assets: [
    {
      id: 'ring',
      kind: 'precious-metals',
      displayName: 'Sample ring',
      investable: false,
      metal: { metal: 'gold', weight: 5, unit: 'gram', purityPct: 75 },
      purchasedOn: '2020-01-01',
      purchaseCost: 300,
    },
  ],
  priceHistory: { 'GC=F': [{ date: today, close: 3110.34768 }] },
}

test('the user adds a piece of jewelry and sees it priced by weight', async ({ page }) => {
  await openVault(page, await vaultFile(payload))
  const section = page.getByTestId('jewelry')
  await expect(section.getByTestId('jewelry-row')).toHaveCount(1)

  await section.getByRole('button', { name: 'Add jewelry' }).click()
  await page.getByLabel('Name').fill('Sample bracelet')
  await page.getByLabel('Metal weight').fill('10')
  await page.getByLabel('Metal purity percent').fill('87.5')
  await page.getByLabel('Purchase date').fill('2021-05-01')
  await page.getByLabel('Purchase cost').fill('600')
  await page.getByRole('button', { name: 'Add asset' }).click()

  const bracelet = section.getByTestId('jewelry-row').filter({ hasText: 'Sample bracelet' })
  // 10 g of 21K at 100 per pure gram is 875; the net is 875 - 600.
  await expect(bracelet).toContainText('21K (87.5%)')
  await expect(bracelet.getByTestId('jewelry-value')).toHaveText('$875.00')
  await expect(bracelet.getByTestId('jewelry-net')).toHaveText('$275.00')

  // The wide table scrolls inside its box: the section stays inside the page column.
  await page.setViewportSize({ width: 800, height: 800 })
  const edges = await page.evaluate(() => ({
    main: document.querySelector('main')!.getBoundingClientRect().right,
    section: document.querySelector('[data-testid="jewelry"]')!.getBoundingClientRect().right,
    viewport: document.documentElement.clientWidth,
  }))
  expect(edges.section).toBeLessThanOrEqual(edges.main + 0.5)
  expect(edges.main).toBeLessThanOrEqual(edges.viewport + 0.5)
})
