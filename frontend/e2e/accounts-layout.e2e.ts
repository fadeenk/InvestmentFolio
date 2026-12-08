import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { goInApp, openVault, vaultFile } from './vault'

// Made-up accounts: many, with long names, and half of them closed.
const OPEN_COUNT = 9
const CLOSED_COUNT = 9

function account(i: number, closed: boolean) {
  return {
    id: `acct-${i}`,
    kind: 'investment',
    displayName: `${closed ? 'Closed' : 'Open'} sample brokerage account with a long name ${i}`,
    valuationMode: 'typed',
    closedOn: closed ? '2024-01-31' : null,
    bank: 'OTHER',
    type: 'BROKERAGE',
    accountNumber: `0000${i}`,
  }
}

const payload = {
  schemaVersion: 5,
  owners: [{ id: 'o1', name: 'Me' }],
  assets: [
    ...Array.from({ length: OPEN_COUNT }, (_, i) => account(i, false)),
    ...Array.from({ length: CLOSED_COUNT }, (_, i) => account(OPEN_COUNT + i, true)),
  ],
}

interface Edges {
  viewport: number
  main: number
  bar: { right: number; height: number }
  overflowing: string[]
}

/** Right edges of the page column, the filter bar and each control in the bar. */
async function measure(page: Page): Promise<Edges> {
  return page.evaluate(() => {
    const main = document.querySelector('main')!.getBoundingClientRect()
    const bar = document.querySelector('[data-testid="account-filter-bar"]')!.getBoundingClientRect()
    const overflowing = [...document.querySelectorAll('[data-testid="account-filter-bar"] button, [data-testid="account-filter-bar"] [role="switch"]')]
      .filter((el) => el.getBoundingClientRect().right > bar.right + 0.5)
      .map((el) => el.textContent?.trim() ?? '')
    return { viewport: document.documentElement.clientWidth, main: main.right, bar: { right: bar.right, height: bar.height }, overflowing }
  })
}

function expectInside(edges: Edges): void {
  expect(edges.overflowing, 'controls past the right edge of the filter bar').toEqual([])
  expect(edges.bar.right).toBeLessThanOrEqual(edges.main + 0.5)
  expect(edges.main).toBeLessThanOrEqual(edges.viewport + 0.5)
  // One row of controls: the bar does not grow with the number of accounts.
  expect(edges.bar.height).toBeLessThan(80)
}

test.beforeEach(async ({ page }) => {
  await openVault(page, await vaultFile(payload))
})

for (const [label, path] of [
  ['Dashboard', '/dashboard'],
  ['Positions', '/positions'],
] as const) {
  test(`the ${label} account filter stays inside the page`, async ({ page }) => {
    await goInApp(page, label, path)
    await page.getByTestId('account-filter-bar').waitFor()
    expectInside(await measure(page))

    await page.setViewportSize({ width: 800, height: 800 })
    expectInside(await measure(page))
  })
}

test('the Dashboard hides closed accounts until the user shows them', async ({ page }) => {
  await goInApp(page, 'Dashboard', '/dashboard')
  const table = page.getByTestId('accounts-table')
  await expect(table.getByText(/^Open sample/)).toHaveCount(OPEN_COUNT)
  await expect(table.getByText(/^Closed sample/)).toHaveCount(0)

  await page.getByRole('switch', { name: 'Show closed accounts' }).click()
  await expect(table.getByText(/^Closed sample/)).toHaveCount(CLOSED_COUNT)
  expectInside(await measure(page))
})
