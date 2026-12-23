import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { NAV_ITEMS } from '../app/utils/navigation'
import { openVault, vaultFile } from './vault'

const payload = {
  schemaVersion: 6,
  owners: [{ id: 'o1', name: 'Me' }],
  assets: [{ id: 'house', kind: 'property', displayName: 'Sample house' }],
  valuations: [{ id: 'v1', itemId: 'house', date: '2026-01-05', value: 500000 }],
}

test.use({ viewport: { width: 360, height: 740 }, hasTouch: true })

const bar = (page: Page) => page.getByTestId('bottom-bar')

test('each of the 8 pages opens with 2 taps or less, and the bar names the open page', async ({ page }) => {
  await openVault(page, await vaultFile(payload))
  expect(NAV_ITEMS).toHaveLength(8)

  for (const { label, to, isInBar } of [...NAV_ITEMS.slice(1), NAV_ITEMS[0]!]) {
    // One tap on the bar, or one on "More" and one on the menu.
    if (isInBar) await bar(page).getByRole('link', { name: label }).tap()
    else {
      await bar(page).getByRole('button', { name: 'More pages' }).tap()
      await page.getByRole('menuitem', { name: label }).tap()
    }
    await page.waitForURL(`**${to}`)
    await expect(bar(page).getByText(label, { exact: true })).toBeVisible()
  }
})

test('the bar does not scroll sideways, and no name is cut or touches the next one', async ({ page }) => {
  await openVault(page, await vaultFile(payload))
  // "Transactions" is the longest name that can take the place of "More".
  for (const inMenu of ['Transactions', 'Settings']) {
    await bar(page).getByRole('button', { name: 'More pages' }).tap()
    await page.getByRole('menuitem', { name: inMenu }).tap()
    await expect(bar(page).getByText(inMenu, { exact: true })).toBeVisible()

    const { inner, outer, names } = await bar(page).evaluate((el) => ({
      inner: el.scrollWidth,
      outer: el.clientWidth,
      names: [...el.querySelectorAll('span.whitespace-nowrap')].map((name) => {
        const box = name.getBoundingClientRect()
        return { text: name.textContent, left: box.left, right: box.right }
      }),
    }))
    expect(inner).toBeLessThanOrEqual(outer)
    expect(names).toHaveLength(5)
    let edge = 0
    for (const { text, left, right } of names) {
      expect(left, `${text} starts after the name before it`).toBeGreaterThanOrEqual(edge)
      edge = right + 2
    }
    expect(edge).toBeLessThanOrEqual(362)
  }
})
