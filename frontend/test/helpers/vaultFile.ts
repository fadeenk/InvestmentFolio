import { vi } from 'vitest'
import type { VaultPayload } from '~/types/vault'
import * as vaultUtils from '~/utils/vault'

const realDeriveKey = vaultUtils.deriveKey

/** Make the key derivation fast. The files that `vaultBytes` makes use the same key. */
export function useFastKeys(): void {
  vi.spyOn(vaultUtils, 'deriveKey').mockImplementation((passphrase, salt) => realDeriveKey(passphrase, salt, 1))
}

/** A real encrypted vault file. */
export async function vaultBytes(payload: VaultPayload, passphrase: string, salt = vaultUtils.randomSalt()): Promise<ArrayBuffer> {
  const { iv, ciphertext } = await vaultUtils.encryptPayload(payload, await realDeriveKey(passphrase, salt, 1))
  return vaultUtils.buildVaultBuffer(salt, iv, ciphertext)
}

export async function readVault(bytes: ArrayBuffer, passphrase: string): Promise<VaultPayload> {
  const { salt, iv, ciphertext } = vaultUtils.parseVaultBuffer(bytes)
  return vaultUtils.decryptPayload(ciphertext, iv, await realDeriveKey(passphrase, salt, 1))
}

/** A file on disk with the handle that the browser gives for it. Another program changes the file through `bytes`. */
export function diskFile(bytes: ArrayBuffer = new ArrayBuffer(0)) {
  const disk = {
    bytes,
    /** Runs while the browser writes, before the new content is on disk. */
    whileWriting: async (): Promise<void> => {},
    /** Runs while the browser looks up the permission. */
    whileAsking: async (): Promise<void> => {},
    writes: 0,
    permission: 'granted' as 'granted' | 'denied' | 'prompt',
    permissionRequests: 0,
    handle: null as unknown as FileSystemFileHandle,
  }
  disk.handle = {
    kind: 'file',
    name: 'sample.iFolio',
    getFile: async () => new File([disk.bytes], 'sample.iFolio'),
    queryPermission: async () => {
      await disk.whileAsking()
      return disk.permission
    },
    requestPermission: async () => {
      disk.permissionRequests++
      return disk.permission
    },
    createWritable: async () => {
      let next: ArrayBuffer = new ArrayBuffer(0)
      return {
        write: async (buffer: ArrayBuffer) => {
          next = buffer
        },
        close: async () => {
          await disk.whileWriting()
          disk.bytes = next
          disk.writes++
        },
      }
    },
  } as unknown as FileSystemFileHandle
  return disk
}
