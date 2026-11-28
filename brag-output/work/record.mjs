// Drives the real iFolio app frame by frame on a virtual clock and captures 1920x1080 PNGs.
// usage: node record.mjs [--only=12,95,130] [--until=8.5]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { APP, launch, sleep } from './common.mjs'

const FPS = 30
const DUR = 23.5
const N = Math.round(FPS * DUR)
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1]
const only = arg('only') ? new Set(arg('only').split(',').map(Number)) : null
const until = arg('until') ? Number(arg('until')) : DUR
const outDir = arg('out') ?? (only ? 'stills' : 'frames')
mkdirSync(new URL(`./${outDir}/`, import.meta.url), { recursive: true })

const CLICK_UNLOCK = 2.9
const DERIVE_HOLD_MS = 1005

// ── Choreography ──
const PASS = 'maple-orbit-1729'
const SIDEBAR = (p) => ({ sel: `aside nav a[href="/${p}"]`, ax: 20 })
const plan = {
  opacity: [
    [0.4, 0], [0.55, 1], [3.05, 1], [3.3, 0],
    [7.2, 0], [7.35, 1], [8.45, 1], [8.7, 0],
    [10.7, 0], [10.85, 1], [15.4, 1], [15.65, 0],
    [16.75, 0], [16.9, 1], [17.6, 1], [17.66, 0],
  ],
  moves: [
    { t0: 0, t1: 0, to: { x: 1300, y: 700 } },
    { t0: 0.45, t1: 0.95, to: { sel: 'input[aria-label="Vault passphrase"]', dx: -70 } },
    { t0: 1.08, t1: 1.5, to: { sel: 'input[aria-label="Vault passphrase"]', dx: 40, dy: 44 } },
    { t0: 2.38, t1: 2.82, to: { sel: 'text:button:Unlock' } },
    { t0: 3.0, t1: 3.4, to: { x: 1180, y: 640 } },
    { t0: 7.2, t1: 7.2, to: { x: 60, y: 480 } },
    { t0: 7.3, t1: 7.86, to: SIDEBAR('positions') },
    { t0: 8.1, t1: 8.66, to: { x: 560, y: 340 } },
    { t0: 10.7, t1: 10.7, to: { x: 60, y: 560 } },
    { t0: 10.8, t1: 11.36, to: SIDEBAR('transactions') },
    { t0: 11.62, t1: 12.12, to: { sel: 'input[aria-label="Filter by symbol"]', dx: -110 } },
    { t0: 12.86, t1: 13.3, to: { sel: 'input[aria-label="Filter by symbol"]', dx: -40, dy: 64 } },
    { t0: 14.3, t1: 14.86, to: SIDEBAR('income') },
    { t0: 15.1, t1: 15.62, to: { x: 560, y: 320 } },
    { t0: 16.75, t1: 16.75, to: { x: 1060, y: 560 } },
    { t0: 16.85, t1: 17.38, to: { sel: 'button[aria-label="Lock vault"]' } },
  ],
  clicks: [1.0, CLICK_UNLOCK, 8.0, 11.5, 12.22, 15.0, 17.5],
}
const actions = [
  ...plan.clicks.map((t) => ({ t, kind: 'click' })),
  ...[...PASS].map((ch, i) => ({ t: 1.15 + i * 0.075, kind: 'type', ch })),
  ...[...'NVDA'].map((ch, i) => ({ t: 12.38 + i * 0.12, kind: 'type', ch })),
].sort((a, b) => a.t - b.t)

// ── Boot ──
const { browser, context, page } = await launch({ stubs: true })
await page.goto(APP + '/', { waitUntil: 'networkidle', timeout: 180000 })
await page.waitForSelector('text=folio.iFolio', { timeout: 60000 })
await page.evaluate(async () => {
  const loads = []
  for (const fam of ['Public Sans', 'JetBrains Mono']) for (const w of [400, 500, 600, 700]) loads.push(document.fonts.load(`${w} 20px "${fam}"`))
  await Promise.all(loads)
  await document.fonts.ready
  // Prefetch every lazy page chunk so navigation never waits on the network.
  const router = document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router
  await Promise.all(router.getRoutes().map((r) => (typeof r.components?.default === 'function' ? r.components.default() : null)))
})
await page.addScriptTag({ content: readFileSync(new URL('./stage.js', import.meta.url), 'utf8') })
await page.evaluate((p) => window.__stage.setPlan(p), plan)
await sleep(500)

const cdp = await context.newCDPSession(page)
await cdp.send('Animation.enable')
await cdp.send('Animation.setPlaybackRate', { playbackRate: 0 })
await page.evaluate(() => window.__vclock.freeze())
let vt0 = await page.evaluate(() => window.__vclock.vt)
let vt = vt0
const advanceTo = async (target) => {
  if (target > vt + 0.001) vt = await page.evaluate(async (ms) => (await window.__vclock.advance(ms), window.__vclock.vt), target - vt)
}
const vaultStatus = () =>
  page.evaluate(() => document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$pinia._s.get('vault')?.status)
async function until_(label, fn, ms = 20000) {
  const start = Date.now()
  while (!(await fn())) {
    if (Date.now() - start > ms) {
      const dbg = await page.evaluate(() => ({
        path: location.pathname,
        status: document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$pinia._s.get('vault')?.status,
        text: document.querySelector('#__nuxt').innerText.slice(0, 400),
        timers: window.__vclock.pendingTimers(),
      }))
      console.log('DEBUG', JSON.stringify(dbg, null, 1))
      await page.screenshot({ path: 'debug.png' })
      throw new Error('timeout waiting for ' + label)
    }
    await sleep(20)
  }
}

const waits = [
  { t: CLICK_UNLOCK + DERIVE_HOLD_MS / 1000 + 0.04, label: 'unlocked', fn: async () => (await vaultStatus()) === 'UNLOCKED' },
  {
    t: 17.5 + 0.16,
    settle: true,
    label: 'lock card',
    fn: () => page.evaluate(() => !!document.querySelector('.vault-terminal-focus') && document.body.innerText.includes('folio.iFolio')),
  },
]

const log = []
process.on('exit', () => writeFileSync(new URL('./timeline-log.json', import.meta.url), JSON.stringify(log)))
let parked = false
let ai = 0
let wi = 0
const t0 = Date.now()
for (let f = 0; f < N; f++) {
  const t = f / FPS
  if (t > until) break
  while (wi < waits.length && waits[wi].t <= t) {
    const w = waits[wi++]
    if (w.settle) {
      let extra = 0
      for (let i = 0; i < 400 && !(await w.fn()); i++) {
        vt = await page.evaluate(async () => (await window.__vclock.advance(16), window.__vclock.vt))
        extra += 16
        await sleep(15)
      }
      vt0 += extra
      console.log(`settled ${w.label} after ${extra}ms virtual`)
    }
    await until_(w.label, w.fn)
  }
  await advanceTo(vt0 + t * 1000)
  const st = await page.evaluate((tt) => window.__stage.frame(tt), t)
  if (st.o > 0.01) {
    await page.mouse.move(st.x, st.y)
    parked = false
  } else if (!parked) {
    await page.mouse.move(1439, 809)
    parked = true
  }
  while (ai < actions.length && actions[ai].t <= t + 1e-6) {
    const a = actions[ai++]
    vt = await page.evaluate(async () => (await window.__vclock.advance(1), window.__vclock.vt))
    if (a.kind === 'click') {
      if (a.t === CLICK_UNLOCK) await page.evaluate((hold) => (window.__deriveReleaseAt = performance.now() + hold), DERIVE_HOLD_MS)
      await page.mouse.down()
      await page.mouse.up()
    } else await page.keyboard.type(a.ch)
    log.push({ f, t, event: a.kind, ch: a.ch })
  }
  await page.evaluate(() => window.__vclock.sync())
  log.push({ f, t, name: st.name, path: st.path })
  if (!only || only.has(f)) {
    const buf = await page.screenshot({ type: 'png', caret: 'hide', scale: 'device' })
    writeFileSync(new URL(`./${outDir}/f_${String(f).padStart(5, '0')}.png`, import.meta.url), buf)
  }
  if (f % 30 === 0) console.log(`frame ${f} t=${t.toFixed(2)} ${st.path} ${st.name ?? ''} (${((Date.now() - t0) / 1000).toFixed(0)}s)`)
}
writeFileSync(new URL('./timeline-log.json', import.meta.url), JSON.stringify(log))
await browser.close()
console.log('done', ((Date.now() - t0) / 1000).toFixed(0) + 's')
