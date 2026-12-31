import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { fakeWorker } from '../test/helpers/worker'
import type { FakeServices } from '../test/helpers/worker'
import type { VaultPayload } from '../app/types/vault'
import { decryptPayload, deriveKey, parseVaultBuffer } from '../app/utils/vault'
import { PASSPHRASE } from './vault'

const FILE_NAME = 'e2e.iFolio'

/** Answer each request to the Worker with made-up data. `log` gets one line for each request, also when `services` changes later. */
export async function routeWorker(page: Page, services: FakeServices, log: string[], gate?: Promise<void>): Promise<void> {
  const answer = fakeWorker(services, log)
  await page.route('http://127.0.0.1:9/**', async (route) => {
    const request = route.request()
    const response = await answer(request.url(), { body: request.postData() })
    await gate
    await route.fulfill({
      status: response.status,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: await response.text(),
    })
  })
}

/** Put the file where the page has a real handle for it: the private file system of the browser. The file picker gives that handle. */
export async function writeDisk(page: Page, file: Buffer): Promise<void> {
  await page.evaluate(
    async ([name, base64]) => {
      const root = await navigator.storage.getDirectory()
      const handle = await root.getFileHandle(name!, { create: true })
      const writable = await handle.createWritable()
      const binary = atob(base64!)
      await writable.write(Uint8Array.from(binary, (c) => c.charCodeAt(0)))
      await writable.close()
    },
    [FILE_NAME, file.toString('base64')],
  )
}

const readDiskOnce = (page: Page): Promise<string> =>
  page.evaluate(async (name) => {
    const root = await navigator.storage.getDirectory()
    const file = await (await root.getFileHandle(name)).getFile()
    const bytes = new Uint8Array(await file.arrayBuffer())
    let binary = ''
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(binary)
  }, FILE_NAME)

export async function readDisk(page: Page): Promise<Buffer> {
  let base64 = ''
  await expect(async () => {
    base64 = await readDiskOnce(page)
  }).toPass({ timeout: 10_000 })
  return Buffer.from(base64, 'base64')
}

export async function readDiskPayload(page: Page): Promise<VaultPayload> {
  const bytes = await readDisk(page)
  const { salt, iv, ciphertext } = parseVaultBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
  return decryptPayload(ciphertext, iv, await deriveKey(PASSPHRASE, salt))
}

/** Open the file on disk with the file picker, so the app can write it. */
export async function openFromDisk(page: Page, file?: Buffer): Promise<void> {
  await page.addInitScript((name) => {
    window.showOpenFilePicker = async () => [await (await navigator.storage.getDirectory()).getFileHandle(name)] as never
  }, FILE_NAME)
  await page.goto('/')
  if (file) await writeDisk(page, file)
  const passphrase = page.getByLabel('Vault passphrase')
  // A click before hydration does nothing, so click until the passphrase field shows.
  await expect(async () => {
    await page.getByRole('button', { name: '$ open vault' }).click()
    await expect(passphrase).toBeVisible({ timeout: 1000 })
  }).toPass({ timeout: 60_000 })
  await passphrase.fill(PASSPHRASE)
  await page.getByRole('button', { name: 'Select vault file' }).click()
  await page.waitForURL('**/net-worth')
}
