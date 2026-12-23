import { generateKeyPairSync } from 'node:crypto'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { VaultPayload } from '../app/types/vault'
import { recalculateDerivedDataFromTransactions } from '../app/utils/ledger'
import { addDays, todayISO } from '../app/utils/netWorth'
import { randomSalt } from '../app/utils/vault'
import { cryptoAccount } from '../test/helpers/crypto'
import { buy, deposit, stockAccount, stockPayload } from '../test/helpers/stock'
import type { FakeServices } from '../test/helpers/worker'
import { bigVault, freshPrices } from './bigVault'
import { openFromDisk, readDisk, readDiskPayload, routeWorker, writeDisk } from './disk'
import { PASSPHRASE, goInApp, openVault, vaultFile } from './vault'

const TODAY = todayISO()
const YESTERDAY = addDays(TODAY, -1)
// A throwaway key made for each run. Nothing here is a real key.
const PRIVATE_KEY = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'sec1', format: 'pem' }) as string

function closes(close: number): Array<{ date: string; close: number }> {
  return Array.from({ length: 41 }, (_, i) => ({ date: addDays(TODAY, i - 40), close }))
}

/** A made-up brokerage account with 10 shares, $1,000 in cash and prices up to yesterday. */
function sample(overrides: Partial<VaultPayload> = {}): VaultPayload {
  const payload = stockPayload([deposit(2000, YESTERDAY), buy(10, 100, YESTERDAY)], {
    schemaVersion: 9,
    priceHistory: { ABCD: closes(100).slice(0, -1) },
    ...overrides,
  })
  recalculateDerivedDataFromTransactions(payload)
  return payload
}

function withCoinbase(): VaultPayload {
  return sample({
    assets: [stockAccount(), cryptoAccount('w1', 'Sample exchange')],
    exchangeConnections: [
      {
        id: 'x1',
        provider: 'coinbase',
        accountId: 'w1',
        lastSyncedAt: null,
        startDate: null,
        keyName: 'organizations/o/apiKeys/k',
        privateKey: PRIVATE_KEY,
      },
    ],
  })
}

const PRICES: FakeServices = { history: { ABCD: closes(110) }, price: { ABCD: 112 }, fund: { missing: ['ABCD'] } }

const status = (page: Page) => page.getByTestId('sync-status')

/** Unlock the file that the browser remembers. */
async function unlockAgain(page: Page): Promise<void> {
  await page.getByLabel('Vault passphrase').fill(PASSPHRASE)
  await page.getByRole('button', { name: 'Unlock' }).click()
  await page.waitForURL('**/net-worth')
}

test('a Sync starts when the file opens, the page stays usable, and the file has the new values', async ({ page }) => {
  const log: string[] = []
  let answer = (): void => {}
  await routeWorker(page, PRICES, log, new Promise((resolve) => (answer = resolve)))
  await openFromDisk(page, await vaultFile(sample()))

  await expect(status(page)).toContainText('Updating: stocks')
  // The page is not blocked during the reads.
  await goInApp(page, 'Positions', '/positions')
  await expect(page.getByRole('cell', { name: 'ABCD' }).first()).toBeVisible()
  await expect(status(page)).toContainText('Updating: stocks')

  answer()
  await expect(status(page)).toContainText('Up to date,')
  await expect(page.getByText('$1,120.00').first()).toBeVisible()
  await expect(page.locator('footer')).toContainText('Saved')

  const saved = await readDiskPayload(page)
  expect(saved.positions[0]!.currentPrice).toBe(112)
  expect(saved.assets[0]).toMatchObject({ currentBalance: 2120 })
  expect(saved.lastFullSyncAt).toBeTruthy()

  // Open it again at once: the last full Sync is less than 15 minutes old.
  log.length = 0
  await page.getByRole('button', { name: 'Lock vault' }).click()
  await unlockAgain(page)
  await expect(status(page)).toContainText('Up to date,')
  expect(log).toEqual([])
})

test('the switch in Settings turns the Sync on open off', async ({ page }) => {
  const log: string[] = []
  await routeWorker(page, PRICES, log)
  // The last full Sync is old, so only the switch can stop the next one.
  await openFromDisk(page, await vaultFile(sample({ lastFullSyncAt: '2026-01-05T10:00:00.000Z', syncOnOpen: false })))
  await expect(status(page)).toContainText('Last Sync')
  expect(log).toEqual([])

  await goInApp(page, 'Settings', '/settings')
  const toggle = page.getByRole('switch', { name: 'Sync when I open the file' })
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await page.getByRole('button', { name: 'Save vault now' }).click()
  await expect(page.locator('footer')).not.toContainText('Unsaved')
  expect(log).toEqual([])

  await page.getByRole('button', { name: 'Lock vault' }).click()
  await unlockAgain(page)
  await expect(status(page)).toContainText('Up to date,')
  expect(log).toContain('history ABCD 1mo')
})

test('a source with no answer is named, and "Try again" reads only that one', async ({ page }) => {
  const log: string[] = []
  const services: FakeServices = { ...PRICES }
  await routeWorker(page, services, log)
  await openFromDisk(page, await vaultFile(withCoinbase()))

  await expect(status(page)).toHaveText('Could not read Coinbase. The rest is up to date.')
  await expect(page.getByRole('button', { name: 'Sync', exact: true })).toHaveCount(0)

  await page.getByTestId('sync-details').click()
  const panel = page.getByTestId('sync-panel')
  await expect(panel.getByTestId('sync-source').filter({ hasText: 'Coinbase' })).toContainText('The saved records stay.')
  await expect(panel.getByTestId('sync-source').filter({ hasText: 'Stocks and funds' })).toContainText('1 price read')
  await page.keyboard.press('Escape')

  log.length = 0
  services.coinbase = { accounts: ['a1'], records: { a1: [] } }
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(status(page)).toContainText('Up to date,')
  expect(log.length).toBeGreaterThan(0)
  expect(log.filter((line) => !line.startsWith('coinbase'))).toEqual([])
})

test('a Sync does not overwrite a file that is newer on disk, and the user can reload it', async ({ page }) => {
  await routeWorker(page, PRICES, [])
  const salt = randomSalt()
  await openFromDisk(page, await vaultFile(sample({ lastFullSyncAt: new Date().toISOString() }), salt))
  await expect(status(page)).toContainText('Up to date,')

  // Another device wrote the file: its deposit is larger.
  const other = await vaultFile(sample({ transactions: [deposit(5000, YESTERDAY), buy(10, 100, YESTERDAY)] }), salt)
  await writeDisk(page, other)

  await page.getByRole('button', { name: 'Sync', exact: true }).click()
  const notice = page.getByTestId('file-changed')
  await expect(notice).toContainText('was not overwritten')
  expect((await readDisk(page)).equals(other)).toBe(true)
  await expect(page.locator('footer')).toContainText('Unsaved')

  await notice.getByRole('button', { name: 'Reload the file' }).click()
  await expect(notice).toHaveCount(0)
  // The file from the other device has no full Sync, so one starts: 4,000 cash and 10 shares at 112.
  await expect(page.getByTestId('net-worth')).toHaveText('$5,120.00')
  await expect(page.locator('footer')).not.toContainText('Unsaved')
  expect((await readDiskPayload(page)).transactions[0]!.price).toBe(5000)
})

test('without a file to write, the change shows as unsaved and nothing is downloaded', async ({ page }) => {
  let downloads = 0
  page.on('download', () => downloads++)
  await routeWorker(page, PRICES, [])
  await openVault(page, await vaultFile(sample()))

  await expect(status(page)).toContainText('Up to date,')
  await expect(page.locator('footer')).toContainText('Unsaved')
  expect(downloads).toBe(0)
})

test('a Sync of a 14 MB file does not block the page', async ({ page }) => {
  const payload = bigVault()
  payload.syncOnOpen = false
  const symbols = [...new Set(payload.positions.map((position) => position.symbol))]
  await routeWorker(page, { history: freshPrices(payload), fund: { missing: symbols } }, [])
  const file = await vaultFile(payload)
  expect(file.length).toBeGreaterThan(13_000_000)
  await openFromDisk(page, file)
  await expect(status(page)).toHaveText('No Sync yet')
  await page.waitForLoadState('networkidle')

  await page.evaluate(() => {
    const w = window as unknown as { longest: number }
    w.longest = 0
    let last = performance.now()
    setInterval(() => {
      const now = performance.now()
      w.longest = Math.max(w.longest, now - last)
      last = now
    }, 10)
  })
  await page.getByRole('button', { name: 'Sync', exact: true }).click()
  await expect(status(page)).toContainText('Up to date,', { timeout: 30_000 })
  await expect(page.locator('footer')).not.toContainText('Unsaved')

  const longest = await page.evaluate(() => (window as unknown as { longest: number }).longest)
  test.info().annotations.push({ type: 'longest block', description: `${Math.round(longest)} ms` })
  // A production build on a desktop stays under 200 ms. The dev server and a CI machine are slower.
  expect(longest).toBeLessThan(1000)
})

test('offline shows the time of the values, and no Sync starts', async ({ page, context }) => {
  const log: string[] = []
  await routeWorker(page, PRICES, log)
  await openVault(page, await vaultFile(sample({ lastFullSyncAt: '2026-01-05T10:00:00.000Z', syncOnOpen: false })))
  await context.setOffline(true)
  await expect(status(page)).toContainText('Offline. Values from')
  expect(log).toEqual([])
  await context.setOffline(false)
  await expect(status(page)).toContainText('Last Sync')
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the status and its button show on every page, also with a long message', async ({ page }) => {
    await routeWorker(page, PRICES, [])
    await openVault(page, await vaultFile(withCoinbase()))
    await expect(status(page)).toHaveText('Could not read Coinbase. The rest is up to date.')

    for (const path of [
      '/net-worth',
      '/net-worth/update',
      '/dashboard',
      '/positions',
      '/transactions',
      '/income',
      '/allocation',
      '/crypto',
      '/crypto/tax',
      '/settings',
    ]) {
      // Not a page load: that would lock the file.
      await page.evaluate(
        (to) => (window as unknown as { useNuxtApp: () => { $router: { push: (to: string) => Promise<void> } } }).useNuxtApp().$router.push(to),
        path,
      )
      await page.waitForURL(`**${path}`)
      const statusBox = await page.getByTestId('sync-details').boundingBox()
      const buttonBox = await page.getByRole('button', { name: 'Try again' }).boundingBox()
      expect(statusBox, path).not.toBeNull()
      expect(buttonBox, path).not.toBeNull()
      expect(statusBox!.x, path).toBeGreaterThanOrEqual(0)
      expect(statusBox!.x + statusBox!.width, path).toBeLessThanOrEqual(buttonBox!.x)
      expect(buttonBox!.x + buttonBox!.width, path).toBeLessThanOrEqual(390)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), path).toBeLessThanOrEqual(0)
    }

    await page.getByTestId('sync-details').click()
    const panel = await page.getByTestId('sync-panel').boundingBox()
    expect(panel!.x).toBeGreaterThanOrEqual(0)
    expect(panel!.x + panel!.width).toBeLessThanOrEqual(390)
  })
})
