import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { AssetKind, Bank } from '../app/types/enums'
import type { VaultPayload } from '../app/types/vault'
import { recalculateDerivedDataFromTransactions } from '../app/utils/ledger'
import { addDays, todayISO } from '../app/utils/netWorth'
import { randomSalt } from '../app/utils/vault'
import { buy, deposit, stockAccount, stockPayload } from '../test/helpers/stock'
import type { FakeServices } from '../test/helpers/worker'
import { bigVault } from './bigVault'
import { openFromDisk, readDisk, readDiskPayload, routeWorker, writeDisk } from './disk'
import { dropFiles, fileRow, openUpdatePage } from './update'
import { openVault, vaultFile } from './vault'

const TODAY = todayISO()
const ago = (days: number): string => addDays(TODAY, -days)
/** YYYY-MM-DD to the date of a bank file. */
const us = (day: string): string => `${day.slice(5, 7)}/${day.slice(8)}/${day.slice(0, 4)}`

const SCHWAB = 'Date,Action,Symbol,Description,Quantity,Price,Fees & Comm,Amount'
const OPTUM = 'Date,Transaction type,Requested action,Amount,Fund name,Shares,Share price'
const FUND = 'SAMPLE INDEX FUND - A'

const DEPOSIT = `${us(ago(9))},Funds Received,,SAMPLE BANK,,,,$500.00`
const BUY = `${us(ago(8))},Buy,WXYZ,SAMPLE HOLDINGS,5,$20.00,,-$100.00`
const LATER_BUY = `${us(ago(3))},Buy,ABCD,SAMPLE COMPANY,1,$100.00,,-$100.00`

const schwab = (name: string, ...rows: string[]) => ({ name, text: [SCHWAB, ...rows].join('\n') })
const optum = (name: string, ...rows: string[]) => ({ name, text: [OPTUM, ...rows].join('\n') })
const fundBuy = (day: string, shares: number, price: number): string =>
  `${us(day)},PURCHASE OF SHARES,CONTRIBUTIONS,$${(shares * price).toFixed(2)},${FUND},${shares},$${price.toFixed(2)}`
const CONTACTS = { name: 'contacts.csv', text: 'Name,Phone\nSample,1' }

function closes(close: number): Array<{ date: string; close: number }> {
  return Array.from({ length: 41 }, (_, i) => ({ date: ago(40 - i), close }))
}

const PRICES: FakeServices = {
  history: { ABCD: closes(100), WXYZ: closes(25), SMPLX: closes(51), WRNGX: closes(210) },
  price: { ABCD: 100, WXYZ: 26, SMPLX: 52, WRNGX: 210 },
  fund: { missing: ['ABCD', 'WXYZ', 'SMPLX', 'WRNGX', FUND] },
}

const HSA = stockAccount('hsa', { displayName: 'Sample HSA', bank: Bank.OPTUM })

/** One Schwab account with 10 shares and $1,000 in cash, an HSA with no records, and a house with a typed value of $500,000. */
function sample(schwabAccounts = 1, overrides: Partial<VaultPayload> = {}): VaultPayload {
  const accounts = Array.from({ length: schwabAccounts }, (_, i) => stockAccount(`acc${i + 1}`, { displayName: `Sample brokerage ${i + 1}` }))
  const payload = stockPayload([deposit(2000, ago(30)), buy(10, 100, ago(30))], {
    schemaVersion: 9,
    assets: [...accounts, HSA, { id: 'house', kind: AssetKind.Property, displayName: 'Sample house' } as never],
    valuations: [{ id: 'v1', itemId: 'house', date: ago(60), value: 500000 }],
    priceHistory: { ABCD: closes(100) },
    lastFullSyncAt: new Date().toISOString(),
    ...overrides,
  })
  recalculateDerivedDataFromTransactions(payload)
  return payload
}

const bar = (page: Page) => page.getByTestId('save-bar-text')
const saveButton = (page: Page) => page.getByTestId('save-update')
const saved = (page: Page) => page.getByTestId('save-success')
const balance = (page: Page, name: string) => page.getByTestId('result-balance').filter({ hasText: name })

test('a drop of 2 files and a typed value go in with one Save, and a Sync reads the new price', async ({ page }) => {
  const log: string[] = []
  await routeWorker(page, PRICES, log)
  await openFromDisk(page, await vaultFile(sample()))
  await openUpdatePage(page)
  await expect(page.getByTestId('update-source').filter({ hasText: 'Stocks and funds' })).toBeVisible()

  expect(await dropFiles(page, [schwab('march.csv', DEPOSIT, BUY), schwab('april.csv', BUY, LATER_BUY)])).toBe(true)
  await expect(fileRow(page, 'march.csv')).toContainText('2 new records')
  await expect(fileRow(page, 'april.csv')).toContainText('1 new record')
  await expect(fileRow(page, 'april.csv')).toContainText('1 in another file here')
  await page.getByLabel('New value for Sample house').fill('520000')
  await expect(bar(page)).toContainText('2 files and 1 typed value')
  await expect(bar(page)).toContainText('+$20,000.00')
  // Nothing in the open data changes before the save.
  await expect(page.locator('footer')).not.toContainText('Unsaved')

  log.length = 0
  await saveButton(page).click()
  await expect(saved(page)).toContainText('Saved 2 files and 1 typed value.')
  // 1,300 in cash, 11 shares at 100, and 5 shares at 26 once their price is there.
  await expect(balance(page, 'Sample brokerage 1')).toContainText('$2,000.00 → $2,530.00')
  await expect(page.getByTestId('result-net-worth')).toContainText('$502,000.00 → $522,530.00')
  await expect(page.getByTestId('result-unpriced')).toHaveCount(0)
  expect(log.some((line) => line.startsWith('history WXYZ'))).toBe(true)
  await expect(page.locator('footer')).not.toContainText('Unsaved')

  // The Sync may be writing the file at this moment, and then a read fails.
  await expect(async () => {
    const { positions } = await readDiskPayload(page)
    expect(positions.find((position) => position.symbol === 'WXYZ')).toMatchObject({ quantity: 5, currentPrice: 26 })
  }).toPass({ timeout: 10_000 })
  const disk = await readDiskPayload(page)
  expect(disk.transactions).toHaveLength(5)
  expect(disk.valuations.map((v) => v.value).sort()).toEqual([500000, 520000])
})

test('a Schwab file asks for the account when 2 accounts fit', async ({ page }) => {
  await routeWorker(page, PRICES, [])
  await openFromDisk(page, await vaultFile(sample(2)))
  await openUpdatePage(page)
  await dropFiles(page, [schwab('march.csv', DEPOSIT)])

  const row = fileRow(page, 'march.csv')
  await expect(row).toContainText('Which account?')
  await expect(bar(page)).toContainText('march.csv needs an account.')
  await expect(saveButton(page)).toBeDisabled()

  await row.getByRole('button', { name: 'Sample brokerage 2' }).click()
  await expect(row).toContainText('Schwab file for Sample brokerage 2')
  // The button that was pressed is gone: the keyboard stays in the row.
  await expect(row.getByRole('button', { name: 'Change' })).toBeFocused()
  await saveButton(page).click()
  await expect(balance(page, 'Sample brokerage 2')).toContainText('$0.00 → $500.00')
  expect((await readDiskPayload(page)).transactions.filter((t) => t.accountId === 'acc2')).toHaveLength(1)
})

test('a list of more than 4 accounts is a menu', async ({ page }) => {
  await openVault(page, await vaultFile(sample(6)))
  await openUpdatePage(page)
  await dropFiles(page, [schwab('march.csv', DEPOSIT)])
  const row = fileRow(page, 'march.csv')
  await row.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Sample brokerage 5' }).click()
  await expect(row).toContainText('Schwab file for Sample brokerage 5')
  await expect(row.getByRole('button', { name: 'Change' })).toBeFocused()
})

test('an unknown file says so, and the good file beside it goes in', async ({ page }) => {
  await routeWorker(page, PRICES, [])
  await openFromDisk(page, await vaultFile(sample()))
  await openUpdatePage(page)
  await dropFiles(page, [CONTACTS, schwab('march.csv', DEPOSIT)])

  await expect(fileRow(page, 'contacts.csv')).toContainText('Not saved')
  await expect(page.getByTestId('left-out')).toHaveText('Not in the save: contacts.csv.')
  await saveButton(page).click()
  await expect(saved(page)).toContainText('Saved 1 file.')
  await expect(page.getByTestId('result-file').filter({ hasText: 'contacts.csv' })).toContainText('not saved')
  await expect(page.getByTestId('result-file').filter({ hasText: 'march.csv' })).toContainText('1 new record')
  expect((await readDiskPayload(page)).transactions).toHaveLength(3)
})

test('the same file dropped 2 times adds its records once, also after the save', async ({ page }) => {
  await routeWorker(page, PRICES, [])
  await openFromDisk(page, await vaultFile(sample()))
  await openUpdatePage(page)
  const file = schwab('march.csv', DEPOSIT, LATER_BUY)
  await dropFiles(page, [file])
  // The whole page takes a drop, so a file that misses the zone does not replace the app.
  expect(await dropFiles(page, [file], 'typed-values')).toBe(true)
  await expect(page.getByTestId('file-counts')).toHaveCount(2)
  await expect(page.getByTestId('file-counts').nth(0)).toHaveText('2 new records')
  await expect(page.getByTestId('file-counts').nth(1)).toContainText('No new records')
  await expect(page.getByTestId('file-counts').nth(1)).toContainText('2 in another file here')

  await saveButton(page).click()
  await expect(saved(page)).toBeVisible()
  expect((await readDiskPayload(page)).transactions).toHaveLength(4)

  await dropFiles(page, [file])
  await expect(page.getByTestId('file-counts')).toContainText('2 already in the app')
  await saveButton(page).click()
  await expect(page.getByTestId('result-file')).toContainText('No new records')
  await expect(page.getByTestId('result-balance')).toHaveCount(0)
  expect((await readDiskPayload(page)).transactions).toHaveLength(4)
})

test('the user can choose several files, and take one off the list', async ({ page }) => {
  await openVault(page, await vaultFile(sample()))
  await openUpdatePage(page)
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Choose files' }).click()
  const files = [schwab('march.csv', DEPOSIT), schwab('april.csv', DEPOSIT, BUY)]
  await (await chooser).setFiles(files.map(({ name, text }) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) })))
  await expect(fileRow(page, 'april.csv')).toContainText('1 in another file here')

  await page.getByRole('button', { name: 'Take march.csv off the list' }).click()
  await expect(page.getByTestId('file-row')).toHaveCount(1)
  await expect(fileRow(page, 'april.csv')).toContainText('2 new records')
})

test('a new fund name asks for its ticker once, warns about a wrong price, and moves the saved records', async ({ page }) => {
  await routeWorker(page, PRICES, [])
  // Two records are saved under the fund name, from before the app asked.
  const old = (day: string, shares: number, price: number) =>
    buy(shares, price, new Date(us(day)).toISOString(), { accountId: 'hsa', symbol: FUND, description: FUND })
  const payload = sample(1, { transactions: [old(ago(30), 4, 50), old(ago(20), 6, 50)] })
  await openFromDisk(page, await vaultFile(payload))
  await openUpdatePage(page)
  await dropFiles(page, [optum('hsa.csv', fundBuy(ago(20), 6, 50), fundBuy(ago(5), 2, 51))])

  const row = fileRow(page, 'hsa.csv')
  const ticker = row.getByLabel(`What is the ticker of ${FUND}`)
  await expect(ticker).toBeVisible()
  await expect(row).toContainText('1 already in the app')
  await expect(bar(page)).toContainText(`hsa.csv needs the ticker of ${FUND}.`)
  await expect(saveButton(page)).toBeDisabled()

  await ticker.fill('wrngx')
  await expect(row.getByTestId('ticker-check')).toContainText('Check the ticker. WRNGX closed at $210.00')
  await ticker.fill('smplx')
  await expect(row.getByTestId('ticker-check')).toContainText('SMPLX closed at $51.00')
  await expect(row.getByTestId('file-move')).toContainText(`2 saved records of ${FUND} move to SMPLX.`)

  await saveButton(page).click()
  await expect(saved(page)).toBeVisible()
  await expect(page.getByTestId('result-file')).toContainText(`2 saved records of ${FUND} moved to SMPLX.`)
  await expect(async () => {
    const { positions } = await readDiskPayload(page)
    expect(positions.map((position) => [position.symbol, position.quantity, position.currentPrice])).toEqual([['SMPLX', 12, 52]])
  }).toPass({ timeout: 10_000 })
  expect((await readDiskPayload(page)).fundTickers).toEqual({ [FUND]: 'SMPLX' })

  // The next file with that name does not ask.
  await dropFiles(page, [optum('hsa-2.csv', fundBuy(ago(5), 2, 51), fundBuy(ago(1), 1, 52))])
  await expect(fileRow(page, 'hsa-2.csv')).toContainText('1 new record')
  await expect(fileRow(page, 'hsa-2.csv').getByTestId('fund-ticker')).toHaveCount(0)
  await expect(saveButton(page)).toBeEnabled()
})

test('a newer file on disk is not overwritten, and the update can still be saved after the choice', async ({ page }) => {
  await routeWorker(page, PRICES, [])
  const salt = randomSalt()
  await openFromDisk(page, await vaultFile(sample(), salt))
  await openUpdatePage(page)
  const other = await vaultFile(sample(1, { transactions: [deposit(5000, ago(30))] }), salt)
  await writeDisk(page, other)

  await dropFiles(page, [schwab('march.csv', DEPOSIT)])
  await saveButton(page).click()
  await expect(page.getByTestId('save-error')).toContainText('writing the file failed')
  await expect(page.getByTestId('file-changed')).toContainText('was not overwritten')
  expect((await readDisk(page)).equals(other)).toBe(true)

  // The file from the other device comes in, and the bank file can go in again.
  await page.getByTestId('file-changed').getByRole('button', { name: 'Reload the file' }).click()
  await expect(page.getByTestId('file-changed')).toHaveCount(0)
  await dropFiles(page, [schwab('march.csv', DEPOSIT)])
  await expect(fileRow(page, 'march.csv')).toContainText('1 new record')
  await saveButton(page).click()
  await expect(saved(page)).toBeVisible()
  expect((await readDiskPayload(page)).transactions.map((t) => t.price).sort()).toEqual([500, 5000])
})

test('a drop of 3 files with 5,000 rows, and the save, do not block the page of a 14 MB file', async ({ page }) => {
  const payload = bigVault()
  payload.syncOnOpen = false
  const lines: Record<string, string[]> = { acc1: [], acc2: [] }
  for (const tx of payload.transactions) {
    if (!lines[tx.accountId]) continue
    const day = tx.date.slice(0, 10)
    // A bank file has local days, so the saved records get the time that an import gives them.
    tx.date = new Date(us(day)).toISOString()
    if (tx.quantity) lines[tx.accountId]!.push(`${us(day)},${tx.type},${tx.symbol},SAMPLE COMPANY,${tx.quantity},$${tx.price.toFixed(2)},,`)
  }
  const fresh = Array.from({ length: 40 }, (_, i) => `${us(ago(i % 5))},Buy,SYM0${i % 10},SAMPLE COMPANY,${i + 1},$50.00,,`)
  const files = [
    schwab('one.csv', ...lines.acc1!, ...fresh),
    schwab('two.csv', ...lines.acc2!, ...fresh),
    // The first file again, as a second export of the same dates.
    schwab('three.csv', ...lines.acc1!, ...fresh),
  ]
  const rows = files.reduce((sum, { text }) => sum + text.split('\n').length - 1, 0)
  expect(rows).toBeGreaterThan(5000)

  await routeWorker(page, {}, [])
  const file = await vaultFile(payload)
  expect(file.length).toBeGreaterThan(13_000_000)
  await openFromDisk(page, file)
  await openUpdatePage(page)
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
  /** The time of a step and the longest time in it that the page could not answer. */
  const measure = async (name: string, step: () => Promise<void>): Promise<number> => {
    await page.evaluate(() => ((window as unknown as { longest: number }).longest = 0))
    const start = Date.now()
    await step()
    const time = Date.now() - start
    const longest = await page.evaluate(() => (window as unknown as { longest: number }).longest)
    const description = `${time} ms, longest block ${Math.round(longest)} ms`
    test.info().annotations.push({ type: name, description })
    return longest
  }

  const blocks = [
    await measure('drop', async () => {
      await dropFiles(page, files)
      await expect(page.getByTestId('file-row')).toHaveCount(3)
    }),
    await measure('choose the accounts', async () => {
      for (const [name, account] of [
        ['one.csv', 'Sample brokerage acc1'],
        ['two.csv', 'Sample brokerage acc2'],
        ['three.csv', 'Sample brokerage acc1'],
      ] as const) {
        await fileRow(page, name).getByRole('button', { name: account }).click()
        await expect(fileRow(page, name)).toContainText(account)
      }
      await expect(fileRow(page, 'three.csv')).toContainText('40 in another file here')
    }),
    await measure('save', async () => {
      await saveButton(page).click()
      await expect(saved(page)).toBeVisible({ timeout: 30_000 })
    }),
  ]
  await expect(page.getByTestId('result-file').filter({ hasText: 'one.csv' })).toContainText(
    `40 new records, ${lines.acc1!.length.toLocaleString('en-US')} already in the app`,
  )
  // The dev server and a CI machine are slower than a production build.
  expect(Math.max(...blocks)).toBeLessThan(1000)
})

test.describe('at 360 px', () => {
  test.use({ viewport: { width: 360, height: 740 } })

  test('the page does not scroll sideways with files in each state, and the Save button stays on screen', async ({ page }) => {
    await routeWorker(page, PRICES, [])
    await openVault(page, await vaultFile(sample(3)))
    await openUpdatePage(page)
    const longName = `${'transactions-of-the-sample-account-'.repeat(3)}2026.csv`
    await dropFiles(page, [
      schwab(longName, DEPOSIT, BUY),
      CONTACTS,
      optum('hsa.csv', fundBuy(ago(5), 2, 51)),
      schwab('rows.csv', DEPOSIT, `${us(ago(2))},Sample action,ABCD,SAMPLE COMPANY,1,$1.00,,$1.00`),
    ])
    await expect(page.getByTestId('file-row')).toHaveCount(4)
    await fileRow(page, 'transactions-of').getByRole('button', { name: 'Sample brokerage 1' }).click()

    // The field of a typed value is on the screen without a scroll.
    await expect(page.getByTestId('typed-values').getByText('60 days old').filter({ visible: true })).toHaveCount(1)
    const field = await page.getByLabel('New value for Sample house').boundingBox()
    expect(field!.x + field!.width).toBeLessThanOrEqual(360)
    expect(await page.getByTestId('typed-values').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    for (const row of await page.getByTestId('file-row').all()) {
      const box = await row.boundingBox()
      const inside = await row.evaluate((el) => el.scrollWidth <= el.clientWidth)
      expect(inside).toBe(true)
      expect(box!.x + box!.width).toBeLessThanOrEqual(360)
    }
    const button = await saveButton(page).boundingBox()
    expect(button!.x + button!.width).toBeLessThanOrEqual(360)
    expect(button!.y + button!.height).toBeLessThanOrEqual(740 - 56)
  })
})
