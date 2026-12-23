import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

export interface TextFile {
  name: string
  text: string
}

export async function openUpdatePage(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Update balances' }).first().click()
  await page.waitForURL('**/net-worth/update')
  await expect(page.getByTestId('update-files')).toBeVisible()
}

/** Drop files on an element, as a user does from the file manager. False: the browser would open the file in place of the app. */
export async function dropFiles(page: Page, files: readonly TextFile[], testId = 'drop-zone'): Promise<boolean> {
  return page.getByTestId(testId).evaluate((element, list) => {
    const dataTransfer = new DataTransfer()
    for (const { name, text } of list) dataTransfer.items.add(new File([text], name, { type: 'text/csv' }))
    const send = (type: string): boolean => element.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }))
    return !send('dragover') && !send('drop')
  }, files)
}

export const fileRow = (page: Page, name: string) => page.getByTestId('file-row').filter({ hasText: name })
