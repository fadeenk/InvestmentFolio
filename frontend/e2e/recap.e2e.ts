import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { AssetKind } from '../app/types/enums'
import type { VaultPayload } from '../app/types/vault'
import { todayISO } from '../app/utils/netWorth'
import { otherAsset, valuation } from '../test/helpers/allocation'
import { bigVault } from './bigVault'
import { routeWorker } from './disk'
import { PRIVATE_NAMES, amountsOf, recapVault } from './recapVault'
import { openVault, vaultFile } from './vault'

const TODAY = '2026-12-30'
const TITLES = ['Net worth by year, and the change from the year before', 'During 2026, since January 1', 'What I own, on December 30, 2026']
const PHONE = { width: 360, height: 740 }

const recap = (page: Page): Locator => page.getByTestId('recap')
const chart = (page: Page, title: string): Locator => page.getByRole('group', { name: new RegExp(`^${title}\\.`) })
const box = (page: Page): Locator => page.getByTestId('recap-box')

async function goTo(page: Page, path: string): Promise<void> {
  await page.evaluate(
    (to) => (window as unknown as { useNuxtApp: () => { $router: { push: (to: string) => Promise<void> } } }).useNuxtApp().$router.push(to),
    path,
  )
  await page.waitForURL(`**${path}`)
}

async function openRecap(page: Page, payload: VaultPayload = recapVault(TODAY), today = TODAY): Promise<void> {
  await page.clock.install({ time: new Date(`${today}T12:00:00`) })
  await openVault(page, await vaultFile(payload))
  await goTo(page, '/recap')
  await expect(recap(page).getByTestId('recap-bar').first()).toBeVisible()
}

async function choose(page: Page, year: number): Promise<void> {
  await page.getByRole('combobox', { name: 'Year' }).click()
  await page.getByRole('option', { name: String(year) }).click()
  await expect(recap(page).getByRole('heading', { level: 2 })).toHaveText(String(year))
}

async function saved(page: Page, button: string): Promise<{ name: string; bytes: Buffer }> {
  const download = page.waitForEvent('download', { timeout: 15_000 })
  await page.getByRole('button', { name: button, exact: true }).click()
  const file = await download
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) }
}

interface Pixels {
  width: number
  height: number
  background: string
  colors: Record<string, number>
}

const pixels = (page: Page, png: Buffer): Promise<Pixels> =>
  page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(bitmap, 0, 0)
    const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height)
    const colors: Record<string, number> = {}
    for (let i = 0; i < data.length; i += 4) {
      const color = `rgb(${data[i]}, ${data[i + 1]}, ${data[i + 2]})`
      colors[color] = (colors[color] ?? 0) + 1
    }
    return {
      width: bitmap.width,
      height: bitmap.height,
      background: `rgb(${data[0]}, ${data[1]}, ${data[2]})`,
      colors: Object.fromEntries(Object.entries(colors).filter(([, count]) => count > 40)),
    }
  }, png.toString('base64'))

const textCollisions = (svg: Locator): Promise<string[]> =>
  svg.evaluate((el) => {
    const texts = [...el.querySelectorAll('text')].map((text) => ({ name: text.textContent!.trim(), r: text.getBoundingClientRect() }))
    const { left, right, top, bottom } = el.getBoundingClientRect()
    const touch = (a: DOMRect, b: DOMRect) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 4 && b.top < a.bottom - 4
    return [
      ...texts.flatMap((a, i) => texts.slice(i + 1).flatMap((b) => (touch(a.r, b.r) ? [`${a.name} / ${b.name}`] : []))),
      ...texts.flatMap(({ name, r }) => (r.left < left - 1 || r.right > right + 1 || r.top < top - 4 || r.bottom > bottom + 4 ? [`${name} is cut`] : [])),
    ]
  })

test.describe('the page', () => {
  for (const viewport of [{ width: 1280, height: 800 }, PHONE]) {
    for (const scheme of ['light', 'dark'] as const) {
      test(`has the 3 charts in their order with no label cut, ${viewport.width} px, ${scheme}`, async ({ page }) => {
        await page.setViewportSize(viewport)
        await page.emulateMedia({ colorScheme: scheme })
        await openRecap(page)
        await expect(page.locator('html')).toHaveClass(new RegExp(scheme))
        await expect(recap(page).getByRole('heading', { level: 2 })).toHaveText('2026')
        await expect(recap(page).getByTestId('recap-growth')).toHaveText(/^\s*Net worth growth \+\d+%\s*$/)
        await expect(recap(page).getByRole('heading', { level: 3 })).toHaveText(TITLES)
        await expect(recap(page).getByTestId('recap-bar')).toHaveText([
          /\+21%\s*2020/,
          /\+34%\s*2021/,
          /−8%\s*2022/,
          /\+19%\s*2023/,
          /\+15%\s*2024/,
          /\+22%\s*2025/,
          /%\s*2026/,
        ])
        for (const title of TITLES) expect(await textCollisions(chart(page, title).locator('svg'))).toEqual([])
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
        const card = (await recap(page).boundingBox())!
        expect(card.x).toBeGreaterThanOrEqual(0)
        expect(card.x + card.width).toBeLessThanOrEqual(viewport.width)
      })
    }
  }

  test('a past year from 2026 on has the asset classes of its last day', async ({ page }) => {
    await openRecap(page, recapVault('2027-03-10'), '2027-03-10')
    await choose(page, 2026)
    await expect(recap(page).getByRole('heading', { level: 3 }).last()).toHaveText('What I own, at the end of 2026')
    await expect(recap(page).locator('[data-group="us-stocks"]')).toBeVisible()
    await choose(page, 2024)
    await expect(recap(page).getByTestId('recap-bar')).toHaveText([/2019/, /2020/, /2021/, /2022/, /2023/, /2024/])
    const heights = await recap(page)
      .getByTestId('recap-bar')
      .locator('path')
      .evaluateAll((bars) => bars.map((bar) => bar.getBoundingClientRect().height))
    const worths = [224_127, 271_193, 363_399, 334_327, 397_849, 457_527]
    heights.forEach((height, i) => expect(height / heights.at(-1)!).toBeCloseTo(worths[i]! / worths.at(-1)!, 1))
    await expect(recap(page).locator('[data-group="investments"]')).toContainText('44%')
    await expect(recap(page).locator('[data-group="us-stocks"]')).toHaveCount(0)
  })

  test('the picker and the charts work with the keyboard', async ({ page }) => {
    await openRecap(page)
    await page.getByRole('combobox', { name: 'Year' }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('option', { name: '2026' })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('option', { name: '2025' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(recap(page).getByRole('heading', { level: 2 })).toHaveText('2025')

    await chart(page, TITLES[0]!).focus()
    await page.keyboard.press('Home')
    await expect(box(page)).toHaveText(/\+12%\s*2019 against 2018/)
    await page.keyboard.press('ArrowRight')
    await expect(box(page)).toHaveText(/\+21%\s*2020 against 2019/)
    await page.keyboard.press('Escape')
    await expect(box(page)).toHaveCount(0)
  })

  test('the pointer reads a year, a week and a group', async ({ page }) => {
    await openRecap(page)
    await recap(page).locator('[data-year="2022"] path').hover()
    await expect(box(page)).toHaveText(/−8%\s*2022 against 2021/)
    await chart(page, TITLES[1]!).hover({ position: { x: 1, y: 40 } })
    await expect(box(page)).toHaveText(/0%\s*December 31/)
    await recap(page).locator('[data-group="cash"] text').first().hover()
    await expect(box(page)).toContainText('Cash')
    await page.mouse.move(700, 5)
    await expect(box(page)).toHaveCount(0)
  })
})

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, hasTouch: true })

  test('a tap reads each chart inside the screen, and a tap outside closes it', async ({ page }) => {
    await openRecap(page)
    for (const [title, target] of [
      [TITLES[0]!, '[data-year="2020"] path'],
      [TITLES[0]!, '[data-year="2026"] path'],
      [TITLES[2]!, '[data-group="real-estate"] rect'],
    ] as const) {
      await chart(page, title).locator(target).tap()
      await expect(box(page)).toBeVisible()
      const { x, width } = (await box(page).boundingBox())!
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x + width).toBeLessThanOrEqual(PHONE.width)
      await recap(page).getByRole('heading', { level: 2 }).tap()
      await expect(box(page)).toHaveCount(0)
    }
  })
})

for (const scheme of ['light', 'dark'] as const) {
  test(`the images have their sizes, names, colors and charts, with no request to another site, ${scheme}`, async ({ page, baseURL }) => {
    const asked: string[] = []
    page.on('request', (request) => {
      if (!request.url().startsWith(baseURL!) && !/^(blob|data):/.test(request.url())) asked.push(request.url())
    })
    await page.emulateMedia({ colorScheme: scheme })
    await openRecap(page)
    const css = await recap(page).evaluate((el) => {
      const probe = document.createElement('span')
      el.append(probe)
      const resolve = (name: string) => {
        probe.style.color = `var(${name})`
        return getComputedStyle(probe).color
      }
      const found = {
        surface: resolve('--ui-bg-elevated'),
        text: resolve('--ui-text'),
        gain: resolve('--color-accent'),
        cash: resolve('--chart-0'),
        us: resolve('--chart-1'),
      }
      probe.remove()
      return found
    })

    const files = [
      { button: 'Save image', name: 'ifolio-recap-2026.png', height: 1350, colors: [css.gain, css.cash, css.us] },
      { button: `Save an image of this chart: ${TITLES[0]}`, name: 'ifolio-recap-2026-net-worth.png', height: 652, colors: [css.gain] },
      { button: `Save an image of this chart: ${TITLES[1]}`, name: 'ifolio-recap-2026-year.png', height: 572, colors: [css.gain] },
      { button: `Save an image of this chart: ${TITLES[2]}`, name: 'ifolio-recap-2026-owned.png', height: null, colors: [css.cash, css.us] },
    ]
    for (const { button, name, height, colors } of files) {
      const file = await saved(page, button)
      expect(file.name).toBe(name)
      const image = await pixels(page, file.bytes)
      expect(image.width).toBe(1080)
      if (height !== null) expect(image.height).toBe(height)
      expect(image.background).toBe(css.surface)
      for (const color of [css.text, ...colors]) expect(image.colors[color], `${name} has ${color}`).toBeGreaterThan(200)
    }
    await expect(recap(page).getByTestId('recap-bar')).toHaveCount(7)
    expect(asked).toEqual([])
  })
}

test('the images are drawn with the fonts of the page', async ({ page }) => {
  await openRecap(page)
  await page.evaluate(() => {
    const w = window as unknown as { fonts: string[] }
    w.fonts = []
    const draw = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
      w.fonts.push(`${this.font} ${document.fonts.check(this.font.split(',')[0]!, text)}`)
      draw.call(this, text, x, y)
    }
  })
  await saved(page, 'Save image')
  const fonts = await page.evaluate(() => (window as unknown as { fonts: string[] }).fonts)
  expect(fonts.length).toBeGreaterThan(30)
  for (const font of fonts) expect(font).toMatch(/px "?(JetBrains Mono|Public Sans)"?.* true$/)
  const loaded = await page.evaluate(() => [...document.fonts].filter(({ status }) => status === 'loaded').map(({ family }) => family.replaceAll('"', '')))
  expect(loaded).toEqual(expect.arrayContaining(['JetBrains Mono', 'Public Sans']))
})

test('no amount and no name shows on the page, in a tooltip or in the Sync status', async ({ page }) => {
  const payload = recapVault(TODAY, { syncOnOpen: true })
  const amounts = amountsOf(payload)
  expect(amounts.length).toBeGreaterThan(50)
  await routeWorker(page, { historyStatus: 500, fund: { status: 500 } }, [])
  await page.clock.install({ time: new Date(`${TODAY}T12:00:00`) })
  await openVault(page, await vaultFile(payload))
  await expect(page.getByTestId('sync-status')).toContainText('Could not read')

  const leaks = () =>
    page
      .evaluate(() => [document.title, document.documentElement.outerHTML].join('\n'))
      .then((html) => {
        const body = html.replace(/<(script|style)[\s\S]*?<\/\1>/g, '')
        return [...(body.match(new RegExp(PRIVATE_NAMES, 'g')) ?? []), ...amounts.filter((amount) => body.includes(amount)), ...(body.match(/\$\s?\d/g) ?? [])]
      })
  expect((await leaks()).length).toBeGreaterThan(0)

  await page.getByTestId('sync-details').click()
  await expect(page.getByTestId('sync-panel')).toBeVisible()
  await goTo(page, '/recap')
  await expect(recap(page).getByTestId('recap-bar').first()).toBeVisible()
  await expect(page.getByTestId('sync-panel')).toHaveCount(0)
  await expect(page.getByTestId('sync-status')).toHaveText('Some values are not up to date')
  await expect.poll(leaks).toEqual([])

  for (const year of [2026, 2022]) {
    if (year !== 2026) await choose(page, year)
    for (const plot of await recap(page).getByRole('group').all()) {
      await plot.focus()
      for (const key of ['Home', ...Array<string>(12).fill('ArrowRight'), 'End']) {
        await page.keyboard.press(key)
        await expect(box(page)).toBeVisible()
        expect(await leaks()).toEqual([])
      }
    }
    await page.keyboard.press('Escape')
  }

  await goTo(page, '/net-worth')
  await expect(page.getByTestId('sync-status')).toContainText('Could not read')
})

test('a year of a large file shows in well under a second', async ({ page }) => {
  const payload = bigVault()
  payload.syncOnOpen = false
  const thisYear = Number(todayISO().slice(0, 4))
  for (let i = 0; payload.assets.length < 40; i++) {
    const id = `sample-${i}`
    payload.assets.push(otherAsset({ id, displayName: `Sample house ${i}`, kind: AssetKind.Property }))
    for (let back = 1; back <= 7; back++) payload.valuations.push(valuation(id, 1000 * (i + 10 - back), `${thisYear - back}-12-31`))
  }
  expect(payload.transactions.length).toBeGreaterThanOrEqual(5000)
  await openVault(page, await vaultFile(payload))
  await goTo(page, '/recap')
  await expect(recap(page).getByTestId('recap-bar').first()).toBeVisible()
  const times: number[] = []
  for (const year of [thisYear - 1, thisYear, thisYear - 2, thisYear]) {
    await page.getByRole('combobox', { name: 'Year' }).click()
    const option = page.getByRole('option', { name: String(year) })
    await expect(option).toBeVisible()
    await page.evaluate(() => {
      const w = window as unknown as { shownAfter: number; chosenAt: number }
      w.shownAfter = 0
      document.addEventListener('pointerup', () => (w.chosenAt = performance.now()), { once: true, capture: true })
      const heading = document.querySelector('[data-testid="recap"] h2')!
      new MutationObserver((_, observer) => {
        observer.disconnect()
        requestAnimationFrame(() => setTimeout(() => (w.shownAfter = performance.now() - w.chosenAt)))
      }).observe(heading, { characterData: true, childList: true, subtree: true })
    })
    await option.click()
    await expect(recap(page).getByRole('heading', { level: 2 })).toHaveText(String(year))
    await expect.poll(() => page.evaluate(() => (window as unknown as { shownAfter: number }).shownAfter)).toBeGreaterThan(0)
    times.push(await page.evaluate(() => (window as unknown as { shownAfter: number }).shownAfter))
  }
  test.info().annotations.push({ type: 'time to show a year', description: times.map((time) => `${Math.round(time)} ms`).join(', ') })
  expect(Math.max(...times)).toBeLessThan(700)
})
