import { APP, launch, sleep } from './common.mjs'
const { browser, page } = await launch({ stubs: true })
await page.goto(APP + '/', { waitUntil: 'networkidle', timeout: 180000 })
await page.waitForSelector('text=folio.iFolio', { timeout: 60000 })
await sleep(1000)
const info = await page.evaluate(() => {
  const fams = new Set()
  for (const f of document.fonts) fams.add(`${f.family} ${f.weight} ${f.style} ${f.status}`)
  const ids = [...document.body.children].map((e) => `${e.tagName}#${e.id}.${e.className}`)
  const card = document.querySelector('.vault-terminal-focus')?.getBoundingClientRect()
  const inp = document.querySelector('input[aria-label="Vault passphrase"]')?.getBoundingClientRect()
  return { fams: [...fams], ids, card, inp, bodyBg: getComputedStyle(document.body).backgroundColor, htmlClass: document.documentElement.className }
})
console.log(JSON.stringify(info, null, 1))
await page.screenshot({ path: 'peek/lock.png' })
await browser.close()
