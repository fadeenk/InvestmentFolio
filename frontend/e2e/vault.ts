import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { buildVaultBuffer, deriveKey, encryptPayload, randomSalt } from '../app/utils/vault'
import type { VaultPayload } from '../app/types/vault'

export const PASSPHRASE = 'e2e-passphrase'

/** An encrypted `.iFolio` file. The app fills every field the payload leaves out when it opens the file. Two saves of one file have the same salt. */
export async function vaultFile(payload: Partial<VaultPayload>, salt = randomSalt()): Promise<Buffer> {
  const key = await deriveKey(PASSPHRASE, salt)
  const { iv, ciphertext } = await encryptPayload(payload as VaultPayload, key)
  return Buffer.from(buildVaultBuffer(salt, iv, ciphertext))
}

/** Open the file through the fallback file input (the File System Access picker is removed) and wait for the Net worth page. */
export async function openVault(page: Page, file: Buffer): Promise<void> {
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'showOpenFilePicker')
  })
  await page.goto('/')
  const passphrase = page.getByLabel('Vault passphrase')
  // A click before hydration does nothing, so click until the passphrase field shows.
  await expect(async () => {
    await page.getByRole('button', { name: '$ open vault' }).click()
    await expect(passphrase).toBeVisible({ timeout: 1000 })
  }).toPass({ timeout: 60_000 })
  await passphrase.fill(PASSPHRASE)
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Select vault file' }).click()
  await (await chooser).setFiles({ name: 'e2e.iFolio', mimeType: 'application/octet-stream', buffer: file })
  await page.waitForURL('**/net-worth')
}

/** Go to a page inside the app without a reload, which would lock the vault. */
export async function goInApp(page: Page, label: string, path: string): Promise<void> {
  await page.locator('aside').getByRole('link', { name: label }).click()
  await page.waitForURL(`**${path}`)
  // The sidebar stays wide, over the page, while the pointer is on it.
  await page.mouse.move(700, 500)
}
