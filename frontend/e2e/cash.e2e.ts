import { generateKeyPairSync } from 'node:crypto'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { AssetKind, Bank } from '../app/types/enums'
import type { VaultPayload } from '../app/types/vault'
import { recalculateDerivedDataFromTransactions } from '../app/utils/ledger'
import { addDays, todayISO } from '../app/utils/netWorth'
import { coinbaseRecord } from '../test/helpers/coinbase'
import { cryptoAccount } from '../test/helpers/crypto'
import { buy, deposit, stockAccount, stockPayload } from '../test/helpers/stock'
import { fiatAccount } from '../test/helpers/worker'
import { openFromDisk, readDiskPayload, routeWorker } from './disk'
import { openUpdatePage } from './update'
import { goInApp, vaultFile } from './vault'

const TODAY = todayISO()
const ago = (days: number): string => addDays(TODAY, -days)
const PHONE = { width: 360, height: 740 }

function sample(): VaultPayload {
  const payload = stockPayload([deposit(2000, ago(30), { accountId: 'broker' }), buy(10, 100, ago(30), { accountId: 'broker' })], {
    schemaVersion: 10,
    assets: [
      stockAccount('broker', { displayName: 'Sample brokerage' }),
      stockAccount('hsa', { displayName: 'Sample HSA', bank: Bank.OPTUM, cashReadings: [{ date: ago(3), amount: 200 }] }),
      cryptoAccount('exchange', 'Sample exchange'),
      { id: 'house', kind: AssetKind.Property, displayName: 'Sample house' } as never,
    ],
    valuations: [{ id: 'v1', itemId: 'house', date: ago(60), value: 500000 }],
    priceHistory: { ABCD: Array.from({ length: 41 }, (_, i) => ({ date: ago(40 - i), close: 100 })) },
    lastFullSyncAt: new Date().toISOString(),
  })
  recalculateDerivedDataFromTransactions(payload)
  return payload
}

const bar = (page: Page) => page.getByTestId('save-bar-text')
const row = (page: Page, name: string) => page.getByTestId('update-row').filter({ hasText: name })

async function open(page: Page, label: string, path: string): Promise<void> {
  if (page.viewportSize()!.width > 700) return goInApp(page, label, path)
  await page.getByTestId('bottom-bar').getByRole('link', { name: label }).click()
  await page.waitForURL(`**${path}`)
}

for (const { name, viewport } of [
  { name: '1280 px', viewport: { width: 1280, height: 800 } },
  { name: '360 px', viewport: PHONE },
]) {
  test.describe(`at ${name}`, () => {
    test.use({ viewport })

    test('typed cash and a clear go in with one save, and Net worth, Allocation and Investments have them', async ({ page }) => {
      await openFromDisk(page, await vaultFile(sample()))
      await expect(page.getByText('$502,200.00').first()).toBeVisible()
      await openUpdatePage(page)
      await expect(page.getByTestId('cash-group')).toContainText('Cash in accounts')
      await expect(row(page, 'Sample brokerage')).toContainText('$1,000.00')

      await page.getByLabel('New value for Sample brokerage').fill('1500')
      await page.getByLabel('New value for Sample brokerage').press('Enter')
      await expect(page.getByLabel('New value for Sample HSA')).toBeFocused()
      await page.getByLabel('New value for Sample exchange').fill('40')
      await row(page, 'Sample HSA').getByTestId('clear-cash').click()
      await expect(row(page, 'Sample HSA')).toContainText('= $0.00')
      await expect(bar(page)).toContainText('2 typed values and 1 account back to calculated cash')
      await expect(bar(page)).toContainText('+$340.00')

      await page.getByTestId('save-update').click()
      await expect(page.getByTestId('save-success')).toContainText('$502,540.00')
      await expect(row(page, 'Sample brokerage')).toContainText('$1,500.00')
      await expect(row(page, 'Sample HSA').getByTestId('clear-cash')).toHaveCount(0)

      const saved = await readDiskPayload(page)
      expect(saved.assets.map((asset) => [asset.id, 'cashReadings' in asset ? asset.cashReadings : null])).toEqual([
        ['broker', [{ date: TODAY, amount: 1500 }]],
        ['hsa', null],
        ['exchange', [{ date: TODAY, amount: 40 }]],
        ['house', null],
      ])

      await open(page, 'Net worth', '/net-worth')
      await expect(page.getByText('$502,540.00').first()).toBeVisible()
      await open(page, 'Allocation', '/allocation')
      await expect(page.getByTestId('allocation-total')).toHaveText('$502,540.00')
      await expect(page.getByTestId('class-row').filter({ hasText: 'Cash' })).toContainText('$1,540.00')
      await open(page, 'Investments', '/dashboard')
      const brokerage = page.getByTestId('accounts-table').getByRole('row').filter({ hasText: 'Sample brokerage' })
      await expect(brokerage).toContainText('$1,500.00')
      await expect(page.getByText('$2,500.00').first()).toBeVisible()
    })

    test('no cash row or field leaves the screen, and the page does not scroll sideways', async ({ page }) => {
      await openFromDisk(page, await vaultFile(sample()))
      await openUpdatePage(page)
      await row(page, 'Sample HSA').getByTestId('clear-cash').click()
      await page.getByLabel('New value for Sample exchange').fill('+1234567.89')

      for (const name of ['Sample brokerage', 'Sample HSA', 'Sample exchange']) {
        const field = await page.getByLabel(`New value for ${name}`).boundingBox()
        expect(field!.x).toBeGreaterThanOrEqual(0)
        expect(field!.x + field!.width).toBeLessThanOrEqual(viewport.width)
      }
      const button = await row(page, 'Sample HSA').getByTestId('clear-cash').boundingBox()
      expect(button!.x + button!.width).toBeLessThanOrEqual(viewport.width)
      expect(await page.getByTestId('typed-values').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    })
  })
}

function withCoinbase(): VaultPayload {
  const privateKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'sec1', format: 'pem' }) as string
  return {
    ...sample(),
    exchangeConnections: [
      { id: 'x1', provider: 'coinbase', accountId: 'exchange', keyName: 'organizations/o/apiKeys/sample', privateKey, startDate: null, lastSyncedAt: null },
    ],
  }
}

test('a Sync that may not read the USD at Coinbase keeps the typed amount, and takes the new records', async ({ page }) => {
  const reward = coinbaseRecord({ id: 'r1', type: 'staking_reward', created_at: `${ago(2)}T12:00:00Z` }, 'ETH', '2', '6.00')
  const brokerage = { pages: [[fiatAccount('USD', '0', '75.25')]], status: 400 }
  await routeWorker(page, { coinbase: { accounts: ['eth'], records: { eth: [reward] }, brokerage }, history: {}, fund: {} }, [])
  await openFromDisk(page, await vaultFile(withCoinbase()))
  await openUpdatePage(page)
  await page.getByLabel('New value for Sample exchange').fill('40')
  await page.getByTestId('save-update').click()
  await expect(row(page, 'Sample exchange')).toContainText('$40.00')

  await page.getByRole('button', { name: 'Sync', exact: true }).click()
  await expect(async () => {
    const { assets, transactions } = await readDiskPayload(page)
    expect(transactions.map(({ externalId }) => externalId)).toContain('coinbase:r1')
    expect(assets.find(({ id }) => id === 'exchange')).toMatchObject({ cashBalance: 40, cashReadings: [{ date: TODAY, amount: 40 }] })
  }).toPass({ timeout: 15_000 })
  await expect(row(page, 'Sample exchange')).toContainText('$40.00')
})

test('a Sync puts the USD at Coinbase, also what open orders hold, in place of a typed amount, and the row says so', async ({ page }) => {
  const brokerage = { pages: [[fiatAccount('USD', '0', '75.25')]] }
  await routeWorker(page, { coinbase: { accounts: [], records: {}, brokerage }, history: {}, fund: {} }, [])
  await openFromDisk(page, await vaultFile(withCoinbase()))
  await openUpdatePage(page)
  const exchange = row(page, 'Sample exchange')
  await expect(exchange).toContainText('A Sync replaces this amount with the USD balance at Coinbase.')
  await page.getByLabel('New value for Sample exchange').fill('40')
  await page.getByTestId('save-update').click()
  await expect(exchange).toContainText('$40.00')

  await page.getByRole('button', { name: 'Sync', exact: true }).click()
  await expect(exchange).toContainText('$75.25')
  await expect(async () => {
    const { assets } = await readDiskPayload(page)
    expect(assets.find(({ id }) => id === 'exchange')).toMatchObject({
      cashBalance: 75.25,
      currentBalance: 75.25,
      cashReadings: [{ date: TODAY, amount: 75.25 }],
    })
  }).toPass({ timeout: 15_000 })
})
