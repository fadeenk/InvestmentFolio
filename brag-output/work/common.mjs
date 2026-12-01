import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

export const APP = 'http://localhost:3000'
export const WORKER = 'https://worker.mrkannah.workers.dev'
export const EPOCH = Date.parse('2026-10-20T14:30:00-07:00')
const here = (p) => new URL(p, import.meta.url)

export async function launch({ dsf = 4 / 3, stubs = false } = {}) {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--hide-scrollbars=false', '--font-render-hinting=none', '--disable-lcd-text', '--force-color-profile=srgb'],
  })
  const context = await browser.newContext({
    viewport: { width: 1440, height: 810 },
    deviceScaleFactor: dsf,
    colorScheme: 'dark',
    timezoneId: 'America/Los_Angeles',
    locale: 'en-US',
  })
  const quotes = JSON.parse(readFileSync(here('./quotes.json'), 'utf8'))
  await context.route(`${WORKER}/**`, async (route) => {
    const url = new URL(route.request().url())
    const cors = { 'access-control-allow-origin': '*', 'content-type': 'application/json' }
    if (url.pathname.endsWith('/quotes')) {
      const syms = (url.searchParams.get('symbols') ?? '').split(',').filter(Boolean)
      const body = Object.fromEntries(syms.filter((s) => quotes[s]).map((s) => [s, quotes[s]]))
      return route.fulfill({ status: 200, headers: cors, body: JSON.stringify(body) })
    }
    return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ symbol: url.searchParams.get('symbol'), candles: [] }) })
  })
  if (stubs) {
    const vaultBytes = readFileSync(here('./folio.iFolio'))
    await context.route('https://brag.local/**', (route) =>
      route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/octet-stream' }, body: vaultBytes }),
    )
  }
  await context.addInitScript({ content: `window.__VCLOCK_CFG__ = { epoch: ${EPOCH} };\n` + readFileSync(here('./vclock.js'), 'utf8') })
  if (stubs) await context.addInitScript({ content: readFileSync(here('./stubs.js'), 'utf8') })
  const page = await context.newPage()
  page.on('pageerror', (e) => console.log('[pageerror]', e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') console.log(`[console.${m.type()}]`, m.text().slice(0, 300))
  })
  return { browser, context, page }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
