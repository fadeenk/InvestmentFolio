import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { incomePayload } from './incomeVault'
import { goInApp, openVault, vaultFile } from './vault'

const TITLES = ['Income by year', 'Dividends by account', 'Interest by account']
const PHONE = { width: 360, height: 640 }

const chart = (page: Page, title: string): Locator => page.getByRole('group', { name: new RegExp(`^${title}\\.`) })
const card = (page: Page, title: string): Locator => page.locator('main .rounded-sm.border', { has: page.getByText(title, { exact: true }) })
const box = (page: Page): Locator => page.getByTestId('year-box')

async function openInvestments(page: Page, payload = incomePayload()): Promise<void> {
  await openVault(page, await vaultFile(payload))
  if (page.viewportSize()!.width > 700) await goInApp(page, 'Investments', '/dashboard')
  else await page.getByTestId('bottom-bar').getByRole('link', { name: 'Investments' }).click()
  await expect(chart(page, TITLES[0]!).getByTestId('year').first()).toBeVisible()
}

/** Labels that touch another label or a bar, and labels that start outside the chart. */
const collisions = (plot: Locator): Promise<string[]> =>
  plot.evaluate((el) => {
    const texts = [...el.querySelectorAll('svg text')].map((text) => ({ name: text.textContent!, r: text.getBoundingClientRect() }))
    const bars = [...el.querySelectorAll('svg path')].map((path) => ({ name: 'a bar', r: path.getBoundingClientRect() }))
    const touch = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
    const { left, right } = el.getBoundingClientRect()
    return [
      ...texts.flatMap((a, i) => [...texts.slice(i + 1), ...bars].filter((b) => touch(a.r, b.r)).map((b) => `${a.name} / ${b.name}`)),
      ...texts.filter(({ r }) => r.left < left || r.right > right).map(({ name }) => `${name} is cut`),
    ]
  })

/** The cards of the page that are wider than the screen. */
const wideCards = (page: Page): Promise<string[]> =>
  page.locator('main .rounded-sm.border').evaluateAll((cards) =>
    cards.flatMap((el) => {
      const { left, right } = el.getBoundingClientRect()
      return left < 0 || right > window.innerWidth ? [`${el.textContent!.trim().slice(0, 24)}: ${left} to ${right}`] : []
    }),
  )

test('shows 3 charts beside and below the balances, with every year and no text that overlaps', async ({ page }) => {
  await openInvestments(page)

  const rects = await Promise.all(['Account balances', ...TITLES].map(async (title) => (await card(page, title).boundingBox())!))
  const [balances, byType, dividends, interest] = rects
  expect([byType!.y, interest!.y]).toEqual([balances!.y, dividends!.y])
  expect([dividends!.x, interest!.x]).toEqual([balances!.x, byType!.x])
  expect(dividends!.y).toBeGreaterThanOrEqual(balances!.y + balances!.height)

  for (const title of TITLES) {
    const years = chart(page, title).getByTestId('year')
    expect(await years.evaluateAll((all) => all.map((el) => el.getAttribute('data-year')))).toEqual(Array.from({ length: 10 }, (_, i) => String(2017 + i)))
    // At this width every bar has its total above it and its year below it.
    for (const text of await years.allTextContents()) expect(text).toMatch(/^\$[\d.]+K?\s*20\d\d$/)
    expect(await collisions(chart(page, title))).toEqual([])
  }

  // The legend is below the bars, with 5 accounts and the others in one entry.
  const legend = card(page, 'Dividends by account').getByTestId('year-bars-legend')
  await expect(legend.locator('li')).toHaveCount(6)
  await expect(legend.locator('li').last()).toHaveText('8 other accounts')
  const plot = (await chart(page, 'Dividends by account').boundingBox())!
  expect((await legend.boundingBox())!.y).toBeGreaterThanOrEqual(plot.y + plot.height)
  expect(plot.height).toBe(240)
})

test('the box of a year follows the pointer and the arrow keys', async ({ page }) => {
  await openInvestments(page)
  const plot = chart(page, 'Income by year')
  await plot.scrollIntoViewIfNeeded()

  const bar = plot.locator('[data-year="2026"] path').first()
  await bar.hover()
  await expect(box(page)).toContainText('2026')
  await expect(box(page).locator('li')).toHaveText([/^Dividends\s*\$/, /^Interest\s*\$/, /^Fir Individual\s*\$/, ...Array(4).fill(/\$/), /\$/])
  const [covered, target] = [(await box(page).boundingBox())!, (await bar.boundingBox())!]
  expect(covered.x + covered.width <= target.x || covered.x >= target.x + target.width).toBe(true)

  await page.mouse.move(700, 5)
  await expect(box(page)).toHaveCount(0)

  await chart(page, 'Interest by account').focus()
  await page.keyboard.press('ArrowLeft')
  await expect(box(page)).toContainText('2026')
  await page.keyboard.press('Escape')
  await expect(box(page)).toHaveCount(0)
})

test('one selected account has one color and no legend, and a chart with no data says so', async ({ page }) => {
  await openInvestments(page)
  const menu = page.getByTestId('account-filter-bar').getByRole('button', { name: 'Account', exact: true })
  const fills = (title: string) =>
    chart(page, title)
      .locator('path')
      .evaluateAll((paths) => [...new Set(paths.map((path) => path.getAttribute('fill')))])

  await menu.click()
  await page.getByRole('option', { name: 'Fir Individual' }).click()
  await expect(chart(page, 'Dividends by account').getByTestId('year')).toHaveCount(2)
  await expect(page.getByTestId('year-bars-legend')).toHaveCount(1)
  expect(await fills('Dividends by account')).toHaveLength(1)
  expect(await fills('Interest by account')).toEqual(await fills('Dividends by account'))

  await menu.click()
  await page.getByRole('option', { name: 'Birch Roth IRA' }).click()
  await expect(card(page, 'Interest by account')).toContainText('No data available')
  await expect(card(page, 'Dividends by account')).not.toContainText('No data available')
})

test('an account name with HTML in it shows as text', async ({ page }) => {
  const name = '<img src=x onerror="window.hacked = true">'
  await openInvestments(page, incomePayload({ names: { 'Fir Individual': name } }))
  for (const title of TITLES) {
    await chart(page, title).focus()
    await page.keyboard.press('End')
    await expect(box(page)).toContainText(name)
  }
  await expect(card(page, 'Interest by account').getByTestId('year-bars-legend')).toContainText(name)
  expect(await page.locator('main img').count()).toBe(0)
  expect(await page.evaluate(() => 'hacked' in window)).toBe(false)
})

test('30 years stay on the charts, with thinner bars', async ({ page }) => {
  await openInvestments(page, incomePayload({ firstYear: 1997 }))
  for (const viewport of [page.viewportSize()!, PHONE]) {
    await page.setViewportSize(viewport)
    await expect.poll(() => wideCards(page)).toEqual([])
    for (const title of TITLES) {
      await expect(chart(page, title).getByTestId('year')).toHaveCount(30)
      expect(await collisions(chart(page, title))).toEqual([])
    }
  }
})

test('the cards get narrower with the window', async ({ page }) => {
  await openInvestments(page)
  await page.setViewportSize(PHONE)
  await expect.poll(() => wideCards(page)).toEqual([])
})

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, hasTouch: true })

  test('no card is wider than the screen on a fresh load, and no text overlaps', async ({ page }) => {
    await openInvestments(page)
    expect(await wideCards(page)).toEqual([])
    for (const title of TITLES) expect(await collisions(chart(page, title))).toEqual([])

    const cards = await Promise.all(['Account balances', ...TITLES].map(async (title) => (await card(page, title).boundingBox())!))
    cards.slice(1).forEach((below, i) => {
      expect(below.x).toBe(cards[i]!.x)
      expect(below.y).toBeGreaterThanOrEqual(cards[i]!.y + cards[i]!.height)
    })
  })

  /** Tap the chart at the bar of the year. `plot.tap()` can scroll the page first, and the place of the box depends on the scroll. */
  async function tapYear(page: Page, plot: Locator, year: string): Promise<void> {
    const at = await plot
      .locator(`[data-year="${year}"] path`)
      .first()
      .evaluate((el) => {
        const { left, width } = el.getBoundingClientRect()
        return { x: left + width / 2, y: el.closest('[role="group"]')!.getBoundingClientRect().top + 120 }
      })
    await page.touchscreen.tap(at.x, at.y)
    await expect(box(page)).toContainText(year)
  }

  test('the box of each year is below the bars', async ({ page }) => {
    await openInvestments(page)
    for (const title of TITLES) {
      const plot = chart(page, title)
      await plot.evaluate((el) => el.scrollIntoView({ block: 'start' }))
      for (const year of ['2017', '2021', '2026']) {
        await tapYear(page, plot, year)
        // Both edges at one moment, because the page can still move after it opens.
        const gap = () => box(page).evaluate((el) => el.getBoundingClientRect().top - el.closest('[role="group"]')!.getBoundingClientRect().bottom)
        await expect.poll(gap, `${title} ${year}`).toBeGreaterThan(-0.5)
      }
    }
  })

  test('a tap opens the box of a year inside the screen, and a tap outside closes it', async ({ page }) => {
    await openInvestments(page)
    const bar = (await page.getByTestId('bottom-bar').boundingBox())!
    for (const title of TITLES) {
      const plot = chart(page, title)
      // The chart at the lower edge of the screen leaves the least space for the box.
      await plot.evaluate((el) => el.scrollIntoView({ block: 'end' }))
      for (const year of ['2017', '2021', '2026']) {
        await tapYear(page, plot, year)
        await expect
          .poll(async () => {
            const { x: left, y: top, width, height } = (await box(page).boundingBox())!
            return left >= 0 && left + width <= PHONE.width && top >= 0 && top + height <= bar.y
          }, `${title} ${year}`)
          .toBe(true)
      }
    }
    await page.getByText('Interest by account', { exact: true }).tap()
    await expect(box(page)).toHaveCount(0)
  })
})
