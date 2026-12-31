import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { NAV_ITEMS } from '../app/utils/navigation'
import { openVault, vaultFile } from './vault'

const payload = {
  schemaVersion: 6,
  owners: [{ id: 'o1', name: 'Me' }],
  assets: [{ id: 'house', kind: 'property', displayName: 'Sample house', notes: 'Sample note' }],
  valuations: [{ id: 'v1', itemId: 'house', date: '2026-01-05', value: 500000 }],
}

/** The icons on the screen that have a place and no picture. */
function emptyIcons(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('.iconify')]
      .filter((icon) => icon.getBoundingClientRect().width > 0 && getComputedStyle(icon).maskImage === 'none')
      .map((icon) => icon.className),
  )
}

for (const [device, width] of [
  ['desktop', 1280],
  ['phone', 360],
] as const) {
  test(`every icon draws on a site with no server, ${device}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    const asked: string[] = []
    await page.route(/\/api\/_nuxt_icon\/|api\.iconify\.design/, (route) => {
      asked.push(route.request().url())
      return route.fulfill({ status: 404 })
    })
    await openVault(page, await vaultFile(payload))
    await expect(page.getByRole('button', { name: 'Note: Sample house' }).locator('.iconify')).toBeVisible()
    const menu = page.locator(device === 'desktop' ? 'aside' : '[data-testid="bottom-bar"]')

    for (const { label, to, isInBar } of NAV_ITEMS) {
      if (device === 'desktop' || isInBar) await menu.getByRole('link', { name: label }).click()
      else {
        await menu.getByRole('button', { name: 'More pages' }).click()
        await expect(page.getByRole('menuitem', { name: label }).locator('.iconify')).toBeVisible()
        await expect.poll(() => emptyIcons(page), `the menu that opens ${to}`).toEqual([])
        await page.getByRole('menuitem', { name: label }).click()
      }
      await page.waitForURL(`**${to}`)
      await expect(menu.locator('.iconify').first()).toBeVisible()
      await expect(page.getByRole('heading', { name: label, exact: true, level: 1 })).toBeVisible()
      await expect.poll(() => emptyIcons(page), to).toEqual([])
    }
    expect(asked).toEqual([])
  })
}
