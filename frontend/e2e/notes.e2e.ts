import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { goInApp, openVault, vaultFile } from './vault'

const LONG_NOTE = Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of a sample note`).join('\n')

const PAGES = [
  { label: 'Net worth', path: '/net-worth', noted: ['Sample brokerage', 'Sample exchange', 'Sample house', 'Sample mortgage', 'Sample ring'] },
  { label: 'Investments', path: '/dashboard', noted: ['Sample brokerage'] },
  { label: 'Crypto', path: '/crypto', noted: ['Sample exchange'] },
  { label: 'Settings', path: '/settings', noted: ['Sample brokerage', 'Sample exchange'] },
] as const

const ROW = 'tbody tr, [data-testid="crypto-account"], [data-testid="managed-account"]'

function payload(note: string) {
  const account = { ownerId: 'o1', bank: 'OTHER', type: 'BROKERAGE', accountNumber: '' }
  return {
    schemaVersion: 10,
    owners: [{ id: 'o1', name: 'Me' }],
    assets: [
      { ...account, id: 'broker', kind: 'investment', displayName: 'Sample brokerage', notes: note },
      { ...account, id: 'ira', kind: 'investment', displayName: 'Sample retirement', notes: '' },
      { ...account, id: 'exchange', kind: 'crypto', displayName: 'Sample exchange', notes: note },
      { ...account, id: 'wallet', kind: 'crypto', displayName: 'Sample cold wallet', notes: ' \n ' },
      { id: 'house', ownerId: 'o1', kind: 'property', displayName: 'Sample house', notes: note },
      { id: 'car', ownerId: 'o1', kind: 'vehicle', displayName: 'Sample car', notes: '' },
      { id: 'ring', ownerId: 'o1', kind: 'precious-metals', investable: false, displayName: 'Sample ring', notes: note },
      { id: 'chain', ownerId: 'o1', kind: 'precious-metals', investable: false, displayName: 'Sample chain', notes: '' },
    ],
    debts: [
      { id: 'loan', ownerId: 'o1', displayName: 'Sample mortgage', linkedAssetId: 'house', notes: note },
      { id: 'card', ownerId: 'o1', displayName: 'Sample card', notes: '' },
    ],
    valuations: [
      { id: 'v1', itemId: 'house', date: '2026-01-05', value: 500000 },
      { id: 'v2', itemId: 'loan', date: '2026-01-05', value: 300000 },
    ],
  }
}

async function goTo(page: Page, target: (typeof PAGES)[number], width: number): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 })
  if (new URL(page.url()).pathname !== target.path) await goInApp(page, target.label, target.path)
  await expect(page.getByRole('heading', { name: target.label, exact: true, level: 1 })).toBeAttached()
  await page.setViewportSize({ width, height: 800 })
  await expect(page.locator(ROW).filter({ hasText: 'Sample' }).first()).toBeVisible()
}

function rowSizes(page: Page): Promise<{ text: string; width: number; height: number }[]> {
  return page.evaluate(
    (selector) =>
      [...document.querySelectorAll(selector)].map((row) => {
        const { width, height } = row.getBoundingClientRect()
        return { text: row.textContent!.replace(/\s+/g, ' ').trim(), width: Math.round(width * 10) / 10, height: Math.round(height * 10) / 10 }
      }),
    ROW,
  )
}

function sidewaysScroll(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
}

for (const width of [1280, 360]) {
  test(`a row keeps its height and width with the note icon, ${width} px`, async ({ page, context }) => {
    const notedPage = await context.newPage()
    await openVault(page, await vaultFile(payload('')))
    await openVault(notedPage, await vaultFile(payload('Sample note')))

    for (const target of PAGES) {
      await goTo(page, target, width)
      await goTo(notedPage, target, width)

      await expect(page.getByRole('button', { name: /^Note: / })).toHaveCount(0)
      const names = await notedPage.getByRole('button', { name: /^Note: / }).evaluateAll((buttons) => buttons.map((b) => b.getAttribute('aria-label')!))
      expect(names.sort(), target.path).toEqual(target.noted.map((name) => `Note: ${name}`))
      expect(await rowSizes(notedPage), target.path).toEqual(await rowSizes(page))
      expect(await sidewaysScroll(notedPage), target.path).toBeLessThanOrEqual(0)
    }
  })

  test(`a note of 60 lines scrolls inside its box, and the box stays on the screen, ${width} px`, async ({ page }) => {
    await openVault(page, await vaultFile(payload(LONG_NOTE)))

    for (const target of PAGES) {
      await goTo(page, target, width)
      for (const name of target.noted) {
        const button = page.getByRole('button', { name: `Note: ${name}`, exact: true })
        await button.click()
        const box = page.getByTestId('item-note')
        await expect(box).toBeInViewport({ ratio: 1 })
        await expect(box).toContainText('Line 60 of a sample note')
        const { scrolls, sticksOut } = await box.evaluate((el) => ({ scrolls: el.scrollHeight > el.clientHeight, sticksOut: el.scrollWidth > el.clientWidth }))
        expect({ scrolls, sticksOut }, `${target.path} ${name}`).toEqual({ scrolls: true, sticksOut: false })

        await page.keyboard.press('End')
        await expect.poll(() => box.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(1)
        expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0)

        await page.keyboard.press('Escape')
        await expect(box).toHaveCount(0)
        await expect(button).toBeFocused()
      }
    }
  })
}

test('the user types a note with 2 lines and reads it from the row', async ({ page }) => {
  await openVault(page, await vaultFile(payload('')))
  await page.getByRole('button', { name: 'Edit Sample car', exact: true }).click()
  await page.getByLabel('Notes').click()
  await page.keyboard.type('Service in May')
  await page.keyboard.press('Enter')
  await page.keyboard.type('<b>New tires</b>')
  await page.getByRole('button', { name: 'Save changes' }).click()

  await page.getByRole('button', { name: 'Note: Sample car', exact: true }).click()
  expect(await page.getByTestId('item-note').innerText()).toBe('Service in May\n<b>New tires</b>')
})
