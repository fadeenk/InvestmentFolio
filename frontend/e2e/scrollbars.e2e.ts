import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { goInApp, openVault, vaultFile } from './vault'

// A made-up file with 14 Owners that have long names. Each Owner is a slice of the Owner donut on Allocation,
// and a legend this long used to scroll inside the chart.
const COUNT = 14
const payload = {
  schemaVersion: 6,
  owners: Array.from({ length: COUNT }, (_, i) => ({ id: `o${i}`, name: `Owner with a long name number ${i}` })),
  assets: Array.from({ length: COUNT }, (_, i) => ({
    id: `asset-${i}`,
    kind: i % 2 ? 'property' : 'vehicle',
    displayName: `Sample asset number ${i}`,
    ownerId: `o${i}`,
  })),
  valuations: Array.from({ length: COUNT }, (_, i) => [
    { id: `v-${i}`, itemId: `asset-${i}`, date: '2026-01-01', value: 1000 * (i + 1) },
    { id: `w-${i}`, itemId: `asset-${i}`, date: '2026-06-01', value: 1200 * (i + 1) },
  ]).flat(),
}

/**
 * Every element that scrolls vertically, the page itself included. Headless Chromium draws overlay scrollbars,
 * so this counts elements that can scroll, not the width of a drawn bar.
 */
async function verticalScrollers(page: Page): Promise<string[] | null> {
  // The first visit to a page can reload it while the dev server optimizes dependencies.
  return page
    .evaluate(() => {
      const found: string[] = []
      const root = document.documentElement
      if (root.scrollHeight > root.clientHeight && getComputedStyle(root).overflowY !== 'hidden') found.push('document')
      if (document.body.scrollHeight > document.body.clientHeight && getComputedStyle(document.body).overflowY !== 'hidden') found.push('document')
      for (const el of document.querySelectorAll<HTMLElement>('body *')) {
        const { overflowY } = getComputedStyle(el)
        if (overflowY !== 'auto' && overflowY !== 'scroll') continue
        if (el.scrollHeight > el.clientHeight + 1) found.push(`${el.tagName.toLowerCase()}.${el.className}`.slice(0, 100))
      }
      return found
    })
    .catch(() => null)
}

const pages = [
  { label: 'Net worth', path: '/net-worth' },
  { label: 'Allocation', path: '/allocation' },
  { label: 'Dashboard', path: '/dashboard' },
  { label: 'Positions', path: '/positions' },
  { label: 'Transactions', path: '/transactions' },
  { label: 'Income', path: '/income' },
  { label: 'Crypto', path: '/crypto' },
  { label: 'Settings', path: '/settings' },
]

// 1024 wide is a 1280 wide screen at 125% zoom: the Allocation cards get narrow and their labels wrap.
for (const viewport of [
  { width: 1280, height: 800 },
  { width: 1024, height: 700 },
]) {
  test(`every page scrolls in one place only (${viewport.width}x${viewport.height})`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await openVault(page, await vaultFile(payload))

    for (const { label, path } of pages) {
      if (!page.url().endsWith(path)) await goInApp(page, label, path)
      await page.waitForLoadState('networkidle')
      // The charts draw after the page shows.
      await page.waitForTimeout(500)
      await expect
        .poll(async () => (await verticalScrollers(page))?.length, { message: `${path} must have one vertical scroller at most`, timeout: 10_000 })
        .toBeLessThanOrEqual(1)
      const scrollers = (await verticalScrollers(page)) ?? []
      if (path === '/net-worth' || path === '/allocation') expect(scrollers, `${path} is long and scrolls in the app column`).toHaveLength(1)
      expect(scrollers, `${path} scrolls inside the app, not the browser page`).not.toContain('document')
    }
  })
}

test('the Allocation donut cards have no legend that scrolls, and the table names each slice with its color', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 700 })
  await openVault(page, await vaultFile(payload))
  await goInApp(page, 'Allocation', '/allocation')
  const card = page.getByTestId('owner-card')
  await expect(card).toBeVisible()
  await expect(card.locator('.apexcharts-legend-series')).toHaveCount(0)
  await expect(card.getByTestId('owner-row')).toHaveCount(COUNT)
  await expect(card.getByTestId('owner-row').first().locator('span[style*="background-color"]')).toHaveCount(1)
})
