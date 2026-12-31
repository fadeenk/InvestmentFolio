import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { todayISO } from '../app/utils/netWorth'
import { routeWorker } from './disk'
import { heavyVault } from './heavyVault'
import { goInApp, openVault, vaultFile } from './vault'

// Draw classic scrollbars, as Chrome does on Windows: headless Chromium draws overlay bars that take no width,
// and then a second vertical scrollbar leaves no mark on the page width.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })

interface ScrollState {
  /** Pixels the page itself can scroll: the browser draws a scrollbar for the whole window when this is 1 or more. */
  pageOverflow: number
  /** Width the window scrollbar takes from the page. */
  windowBarWidth: number
  /** Pixels the scroll column can scroll sideways: its tables scroll inside their own wrappers. */
  columnOverflowX: number
  /** Every other element that can scroll vertically. */
  scrollers: string[]
}

/** The state of every vertical scroll area. Null while the page reloads (the first visit can reload it for the dev server). */
async function scrollState(page: Page): Promise<ScrollState | null> {
  return page
    .evaluate(() => {
      const root = document.documentElement
      const scrollers: string[] = []
      for (const el of document.querySelectorAll<HTMLElement>('body *')) {
        const { overflowY } = getComputedStyle(el)
        if (overflowY !== 'auto' && overflowY !== 'scroll') continue
        if (el.scrollHeight - el.clientHeight >= 1) scrollers.push(`${el.tagName.toLowerCase()}.${el.className}`.slice(0, 100))
      }
      return {
        pageOverflow: Math.max(root.scrollHeight - root.clientHeight, document.body.scrollHeight - document.body.clientHeight),
        windowBarWidth: window.innerWidth - root.clientWidth,
        columnOverflowX: (() => {
          let el: HTMLElement | null = document.querySelector('main')
          while (el && getComputedStyle(el).overflowY !== 'auto') el = el.parentElement
          return el ? el.scrollWidth - el.clientWidth : 0
        })(),
        scrollers,
      }
    })
    .catch(() => null)
}

async function settledScrollState(page: Page): Promise<ScrollState> {
  let state: ScrollState | null = null
  await expect.poll(async () => (state = await scrollState(page)) !== null, { timeout: 10_000 }).toBe(true)
  return state!
}

/** Move the app's scroll column to the top, the middle or the bottom. */
async function scrollColumnTo(page: Page, where: 'top' | 'middle' | 'bottom'): Promise<void> {
  await page.locator('main').evaluate((main, w) => {
    let el: HTMLElement | null = main
    while (el && getComputedStyle(el).overflowY !== 'auto') el = el.parentElement
    if (!el) throw new Error('No scroll column around main')
    el.scrollTop = w === 'top' ? 0 : w === 'middle' ? (el.scrollHeight - el.clientHeight) / 2 : el.scrollHeight
  }, where)
}

const pages = [
  { label: 'Net worth', path: '/net-worth', long: true },
  { label: 'Allocation', path: '/allocation', long: true },
  { label: 'Investments', path: '/dashboard', long: false },
  { label: 'Positions', path: '/positions', long: false },
  { label: 'Transactions', path: '/transactions', long: false },
  { label: 'Income', path: '/income', long: false },
  { label: 'Crypto', path: '/crypto', long: false },
  { label: 'Recap', path: '/recap', long: false },
  { label: 'Settings', path: '/settings', long: false },
]

for (const viewport of [
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 1280, height: 800 },
  { width: 1024, height: 700 },
  { width: 800, height: 700 },
]) {
  test(`a vault with many accounts and positions scrolls in one place only (${viewport.width}x${viewport.height})`, async ({ page }) => {
    await page.setViewportSize(viewport)
    // The balance charts and their legends show only after a Sync.
    const vault = heavyVault()
    const symbols = vault.positions!.map((position) => position.symbol)
    const history = Object.fromEntries([...symbols, 'GC=F', 'SI=F'].map((symbol) => [symbol, [{ date: todayISO(), close: 120 }]]))
    await routeWorker(page, { history, fund: { missing: symbols } }, [])
    await openVault(page, await vaultFile(vault))
    await expect(page.getByTestId('sync-status')).toContainText('Up to date,')

    for (const { label, path, long } of pages) {
      if (!page.url().endsWith(path)) await goInApp(page, label, path)
      await page.waitForLoadState('networkidle')
      // The charts draw after the page shows.
      await page.waitForTimeout(500)

      // The fixture must make the page tall, or the test proves nothing.
      if (path === '/allocation') await expect(page.getByTestId('fund-row')).toHaveCount(30)
      if (path === '/net-worth') await expect.poll(() => page.locator('main tbody tr').count()).toBeGreaterThan(40)

      for (const where of ['top', 'middle', 'bottom'] as const) {
        await scrollColumnTo(page, where)
        const state = await settledScrollState(page)
        const at = `${path} at the ${where} of the page`
        expect(state.pageOverflow, `${at}: the window itself scrolls, which adds a second scrollbar`).toBeLessThan(1)
        expect(state.windowBarWidth, `${at}: the window draws a scrollbar`).toBe(0)
        expect(state.columnOverflowX, `${at}: the scroll column scrolls sideways`).toBeLessThan(1)
        expect(state.scrollers.length, `${at}: scroll areas: ${state.scrollers.join(' | ')}`).toBeLessThanOrEqual(1)
        if (long) expect(state.scrollers, `${at} is long and scrolls in the app column`).toHaveLength(1)
      }
    }
  })
}

test('the Update page of a vault with many accounts scrolls in one place only', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openVault(page, await vaultFile(heavyVault()))
  await page.getByRole('link', { name: 'Update balances' }).first().click()
  await page.waitForURL('**/net-worth/update')
  await page.waitForLoadState('networkidle')
  await scrollColumnTo(page, 'bottom')
  const state = await settledScrollState(page)
  expect(state.pageOverflow).toBeLessThan(1)
  expect(state.windowBarWidth).toBe(0)
  expect(state.scrollers).toHaveLength(1)
})

// 14 Owners with long names: each is a slice of the Owner donut on Allocation, and a legend this long used to scroll inside the chart.
const COUNT = 14
const manyOwners = {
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

test('the Allocation donut cards have no legend that scrolls, and the table names each slice with its color', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 700 })
  await openVault(page, await vaultFile(manyOwners))
  await goInApp(page, 'Allocation', '/allocation')
  const card = page.getByTestId('owner-card')
  await expect(card).toBeVisible()
  await expect(card.locator('.apexcharts-legend-series')).toHaveCount(0)
  await expect(card.getByTestId('owner-row')).toHaveCount(COUNT)
  await expect(card.getByTestId('owner-row').first().locator('span[style*="background-color"]')).toHaveCount(1)
  const state = await settledScrollState(page)
  expect(state.scrollers.length).toBeLessThanOrEqual(1)
})
