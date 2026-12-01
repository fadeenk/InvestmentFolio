// Loads the fictional seed into the real app, lets the app's own ledger + market code derive
// positions/lots/income/balance history, then encrypts the result in the app's vault format.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { webcrypto as crypto } from 'node:crypto'
import { APP, launch, sleep } from './common.mjs'

const seed = readFileSync(new URL('./seed-payload.json', import.meta.url), 'utf8')
const { browser, page } = await launch()
await page.goto(APP + '/', { waitUntil: 'networkidle', timeout: 180000 })
await page.waitForSelector('text=vault@iFolio', { timeout: 120000 })
console.log('lock screen up')

await page.evaluate((json) => {
  const app = document.querySelector('#__nuxt').__vue_app__
  const pinia = app.config.globalProperties.$pinia
  const vault = pinia._s.get('vault')
  vault.payload = JSON.parse(json)
  vault.status = 'UNLOCKED'
}, seed)
await page.waitForURL('**/dashboard', { timeout: 60000 })
await sleep(1500)
const result = await page.evaluate(async () => {
  const pinia = document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$pinia
  const data = pinia._s.get('data')
  const market = pinia._s.get('market')
  await data.rebuildLedger()
  const vault = pinia._s.get('vault')
  vault.payload.metadata.lastSavedAt = '2026-10-20T15:02:13.000Z'
  return { status: market.syncStatus, err: market.lastError, payload: JSON.stringify(vault.payload) }
})
console.log('market sync', result.status, result.err)
const payload = JSON.parse(result.payload)
console.log('positions', payload.positions.length, 'lots', payload.taxLots.length, 'closed', payload.closedLots.length, 'income', payload.dividends.length)
console.log(
  'accounts',
  payload.accounts.map((a) => `${a.displayName}: ${a.currentBalance} cash ${a.cashBalance} hist ${a.balanceHistory?.length}`),
)
writeFileSync(new URL('./vault-payload.json', import.meta.url), result.payload)

// Peek at each page for layout planning
mkdirSync(new URL('./peek/', import.meta.url), { recursive: true })
for (const p of ['dashboard', 'positions', 'transactions', 'income']) {
  await page.evaluate((path) => document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push(path), '/' + p)
  await sleep(2500)
  await page.screenshot({ path: new URL(`./peek/${p}.png`, import.meta.url).pathname.slice(1) })
}
await browser.close()

// ── Encrypt exactly like frontend/app/utils/vault.ts ──
const enc = new TextEncoder()
const PASS = 'maple-orbit-1729'
const salt = crypto.getRandomValues(new Uint8Array(32))
const iv = crypto.getRandomValues(new Uint8Array(12))
const base = await crypto.subtle.importKey('raw', enc.encode(PASS), 'PBKDF2', false, ['deriveKey'])
const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt'])
const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(result.payload)))
const iter = new Uint8Array(4)
new DataView(iter.buffer).setUint32(0, 600000, false)
const parts = [new Uint8Array([0x46, 0x4f, 0x4c, 0x49]), new Uint8Array([1]), iter, salt, new Uint8Array([1]), iv, ct]
const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0))
let o = 0
for (const p of parts) {
  out.set(p, o)
  o += p.length
}
writeFileSync(new URL('./folio.iFolio', import.meta.url), out)
console.log('vault written', out.length, 'bytes')
