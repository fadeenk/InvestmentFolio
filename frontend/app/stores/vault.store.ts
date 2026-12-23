import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { VaultPayload, Account, DisplayPreferences } from '@/types/vault'
import { VaultStatus } from '@/types/vault'
import { deriveKey, randomSalt, encryptPayload, decryptPayload, buildVaultBuffer, parseVaultBuffer } from '@/utils/vault'
import { accountsOf } from '@/utils/accounts'
import { upgradeStockRecords } from '@/utils/ledger'
import { createEmptyPayload, normalizePayload } from '@/utils/migrate'
import {
  saveHandle,
  loadHandle,
  forgetHandle as clearPersistedHandle,
  getLastFileName,
  isAvailable as isHandleStoreAvailable,
  requestHandlePermission,
  type HandlePermission,
} from '@/utils/vaultHandleStore'

export const useVaultStore = defineStore('vault', () => {
  const status = ref<VaultStatus>(VaultStatus.LOCKED)
  const payload = ref<VaultPayload | null>(null)

  const fileHandle = ref<FileSystemFileHandle | null>(null)

  const _cryptoKey = ref<CryptoKey | null>(null)

  /** Salt used during the most recent key derivation. Kept alongside the
   * non-extractable CryptoKey so saveVault can re-derive the same key. */
  const _sessionSalt = ref<Uint8Array | null>(null)

  const lastError = ref<string | null>(null)

  const isDirty = ref(false)

  /** True when the last save went to a downloaded file instead of the vault file. */
  const lastSaveDownloaded = ref(false)

  const rememberedFileName = ref<string | null>(getLastFileName())
  const isRemembered = computed(() => rememberedFileName.value !== null)

  const isUnlocked = computed(() => status.value === VaultStatus.UNLOCKED)
  const isSaving = computed(() => status.value === VaultStatus.SAVING)
  const hasUnsavedChanges = computed(() => isDirty.value)

  /** Assets of the account kinds (investment, cash, crypto). */
  const accounts = computed<Account[]>(() => accountsOf(payload.value))

  const displayPreferences = computed<DisplayPreferences | null>(() => payload.value?.metadata.displayPreferences ?? null)

  async function createVault(passphrase: string): Promise<void> {
    lastError.value = null
    status.value = VaultStatus.UNLOCKING

    try {
      const salt = randomSalt()
      const key = await deriveKey(passphrase, salt)
      const newPayload = createEmptyPayload()
      const { iv, ciphertext } = await encryptPayload(newPayload, key)
      const buffer = buildVaultBuffer(salt, iv, ciphertext)

      await _writeBuffer(buffer)

      _cryptoKey.value = key
      _sessionSalt.value = salt
      payload.value = newPayload
      isDirty.value = false
      status.value = VaultStatus.UNLOCKED
    } catch (err) {
      status.value = VaultStatus.LOCKED
      lastError.value = err instanceof Error ? err.message : 'Failed to create vault'
      throw err
    }
  }

  async function openVault(input: File | FileSystemFileHandle, passphrase: string): Promise<void> {
    lastError.value = null
    status.value = VaultStatus.UNLOCKING

    try {
      let file: File
      if (input instanceof File) {
        file = input
        fileHandle.value = null
      } else {
        fileHandle.value = input
        const permission = await openPermission(input)
        if (permission !== 'granted') {
          fileHandle.value = null
          throw new DOMException('Permission denied for vault file', 'NotAllowedError')
        }
        file = await input.getFile()
        if (isHandleStoreAvailable()) {
          await saveHandle(input).catch(() => {})
          rememberedFileName.value = input.name
        }
      }
      const buffer = await file.arrayBuffer()
      const { salt, iv, ciphertext } = parseVaultBuffer(buffer)
      const key = await deriveKey(passphrase, salt)
      const decryptedPayload = await decryptPayload(ciphertext, iv, key)

      _cryptoKey.value = key
      _sessionSalt.value = salt
      const { payload: upgradedPayload, migrated } = normalizePayload(decryptedPayload)
      if (migrated) {
        try {
          upgradeStockRecords(upgradedPayload)
        } catch {
          // The file opens with the records it had: a record that the ledger cannot read must not lock the user out.
        }
      }
      payload.value = upgradedPayload
      isDirty.value = migrated
      status.value = VaultStatus.UNLOCKED

      // An upgraded file is saved at once. Without a file handle the user saves it (the file stays marked as changed).
      if (migrated && fileHandle.value) {
        try {
          await saveVault({ downloadFallback: false })
        } catch {
          isDirty.value = true
        }
      }
    } catch (err: Error | unknown) {
      status.value = VaultStatus.LOCKED
      _cryptoKey.value = null
      _sessionSalt.value = null
      payload.value = null

      const msg = err instanceof Error ? (err.message !== '' ? err.message : (err.stack ?? '')) : String(err)
      if (msg.toLowerCase().includes('operation failed') || msg.toLowerCase().includes('decrypt')) {
        lastError.value = 'Incorrect passphrase or corrupted vault file'
      } else {
        lastError.value = msg
      }
      throw err
    }
  }

  async function setFileHandle(handle: FileSystemFileHandle): Promise<void> {
    fileHandle.value = handle
    rememberedFileName.value = handle.name
    if (isHandleStoreAvailable()) {
      await saveHandle(handle).catch(() => {})
    }
  }

  /**
   * Encrypt and write the payload. When the file handle cannot be written, the file is downloaded instead,
   * unless `downloadFallback` is false: then the save fails and the file stays marked as changed.
   */
  async function saveVault(options: { downloadFallback?: boolean } = {}): Promise<void> {
    if (!payload.value || !_cryptoKey.value) return
    lastError.value = null
    status.value = VaultStatus.SAVING

    const saved = payload.value
    const previousSavedAt = saved.metadata.lastSavedAt
    try {
      if (!_sessionSalt.value) {
        throw new Error('Session salt not available — please re-open the vault')
      }
      const salt = _sessionSalt.value
      // The time goes into the file, so it is set before the encryption.
      saved.metadata.lastSavedAt = new Date().toISOString()
      const { iv, ciphertext } = await encryptPayload(saved, _cryptoKey.value)
      const buffer = buildVaultBuffer(salt, iv, ciphertext)

      await _writeBuffer(buffer, options.downloadFallback ?? true)

      isDirty.value = false
      status.value = VaultStatus.UNLOCKED
    } catch (err) {
      // The file on disk is the older one: its time stays.
      saved.metadata.lastSavedAt = previousSavedAt
      status.value = VaultStatus.UNLOCKED
      lastError.value = err instanceof Error ? err.message : 'Save failed'
      throw err
    }
  }

  async function changePassphrase(currentPassphrase: string, nextPassphrase: string): Promise<void> {
    if (!payload.value || !_cryptoKey.value || !_sessionSalt.value) {
      throw new Error('Vault is locked')
    }

    lastError.value = null
    status.value = VaultStatus.SAVING

    try {
      const currentKey = await deriveKey(currentPassphrase, _sessionSalt.value)

      // Validate the provided current passphrase by decrypting a probe payload.
      const probe = await encryptPayload(payload.value, _cryptoKey.value)
      try {
        await decryptPayload(probe.ciphertext, probe.iv, currentKey)
      } catch {
        throw new Error('Current passphrase is incorrect')
      }

      const nextSalt = randomSalt()
      const nextKey = await deriveKey(nextPassphrase, nextSalt)
      payload.value.metadata.lastSavedAt = new Date().toISOString()
      const { iv, ciphertext } = await encryptPayload(payload.value, nextKey)
      const buffer = buildVaultBuffer(nextSalt, iv, ciphertext)

      await _writeBuffer(buffer)

      _cryptoKey.value = nextKey
      _sessionSalt.value = nextSalt
      isDirty.value = false
      status.value = VaultStatus.UNLOCKED
    } catch (err) {
      status.value = VaultStatus.UNLOCKED
      lastError.value = err instanceof Error ? err.message : 'Passphrase update failed'
      throw err
    }
  }

  function lockVault(): void {
    payload.value = null
    _cryptoKey.value = null
    _sessionSalt.value = null
    fileHandle.value = null
    isDirty.value = false
    lastError.value = null
    status.value = VaultStatus.LOCKED
  }

  function markDirty(): void {
    isDirty.value = true
  }

  function mutatePayload(fn: (p: VaultPayload) => void): void {
    if (!payload.value) throw new Error('Vault is locked')
    fn(payload.value)
    markDirty()
  }

  function mutatePayloadSilent(fn: (p: VaultPayload) => void): void {
    if (!payload.value) throw new Error('Vault is locked')
    fn(payload.value)
    // Intentionally does NOT set isDirty — used for auto-synced system metadata
    // (e.g. OAuth token status) that should not trigger the "unsaved changes"
    // indicator.
  }

  /** Access to open a file: write access when the user allows it, else read access. Saving asks for write access again. */
  async function openPermission(handle: FileSystemFileHandle): Promise<HandlePermission> {
    const write = await requestHandlePermission(handle, 'readwrite')
    if (write === 'granted') return write
    // Without write access, read access given earlier still opens the file. Never ask a second time: the user may have dismissed the first question.
    const read = await handle.queryPermission({ mode: 'read' }).catch(() => 'denied' as const)
    return read === 'granted' ? 'granted' : write
  }

  async function _writeBuffer(buffer: ArrayBuffer, downloadFallback = true): Promise<void> {
    lastSaveDownloaded.value = false
    if (fileHandle.value) {
      // A refusal ends the handle's use. A missing click (`prompt`) does not: the next click on Save can still ask.
      let keepHandle = false
      let refused = false
      try {
        const permission = await requestHandlePermission(fileHandle.value, 'readwrite')
        if (permission !== 'granted') {
          keepHandle = permission === 'prompt'
          refused = permission === 'denied'
          throw new DOMException(
            keepHandle ? 'The browser needs a click to allow writing to the vault file' : 'Permission denied for vault file handle',
            'NotAllowedError',
          )
        }
        const writable = await fileHandle.value.createWritable()
        await writable.write(buffer)
        await writable.close()
        return
      } catch (err) {
        // A refused handle never works again in this session, so a background save drops it too.
        if (refused) fileHandle.value = null
        if (!downloadFallback) throw err
        const msg = err instanceof Error ? err.message : 'Failed to write to vault file'
        if (keepHandle) {
          lastError.value = `Could not write to the vault file: ${msg}. Click Save to allow it.`
        } else {
          fileHandle.value = null
          lastError.value = `Vault file handle expired: ${msg}. Please re-select your vault file.`
        }
      }
    }

    if (!downloadFallback) throw new Error('No writable vault file handle.')

    lastSaveDownloaded.value = true
    const blob = new Blob([buffer], { type: 'application/octet-stream' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'folio.iFolio'
    a.click()
    URL.revokeObjectURL(url)
  }

  /**
   * The remembered file handle, with access to read and save it. Call it from a click: after a restart the browser asks the user once.
   * Null when no handle is stored or the user did not allow access.
   */
  async function tryQuickOpen(): Promise<FileSystemFileHandle | null> {
    if (!isHandleStoreAvailable()) return null
    const handle = await loadHandle()
    if (!handle) return null
    const permission = await openPermission(handle)
    return permission === 'granted' ? handle : null
  }

  return {
    status,
    lastError,
    isDirty,
    lastSaveDownloaded,
    fileHandle,
    isUnlocked,
    isSaving,
    hasUnsavedChanges,
    accounts,
    displayPreferences,
    payload,
    createVault,
    openVault,
    setFileHandle,
    saveVault,
    changePassphrase,
    lockVault,
    markDirty,
    mutatePayload,
    mutatePayloadSilent,
    tryQuickOpen,
    forgetHandle: clearPersistedHandle,
    isRemembered,
    rememberedFileName,
  }
})
