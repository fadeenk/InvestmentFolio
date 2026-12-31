import { defineStore } from 'pinia'
import { ref, computed, toRaw } from 'vue'
import type { VaultPayload, Account, DisplayPreferences } from '@/types/vault'
import { VaultStatus } from '@/types/vault'
import { HEADER_BYTES, deriveKey, fileStamp, randomSalt, encryptPayload, decryptPayload, buildVaultBuffer, parseVaultBuffer } from '@/utils/vault'
import { accountsOf } from '@/utils/accounts'
import { downloadFile } from '@/utils/download'
import { upgradeStockRecords } from '@/utils/ledger'
import { createEmptyPayload, normalizePayload } from '@/utils/migrate'
import { todayISO } from '@/utils/netWorth'
import {
  saveHandle,
  loadHandle,
  forgetHandle as clearPersistedHandle,
  getLastFileName,
  isAvailable as isHandleStoreAvailable,
  requestHandlePermission,
  type HandlePermission,
} from '@/utils/vaultHandleStore'

const DEFAULT_FILE_NAME = 'folio.iFolio'
const STOCK_RULES_SCHEMA_VERSION = 9

export class VaultFileChangedError extends Error {
  constructor() {
    super('The vault file changed on disk after it was opened here, so it was not overwritten.')
    this.name = 'VaultFileChangedError'
  }
}

export interface SaveOptions {
  /**
   * A save that no click started. It asks for no permission and downloads nothing, so a file that the browser will not
   * write stays marked as changed. It stops when the file was locked.
   */
  background?: boolean
}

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

  /** True when another program or computer saved the file after this page opened it. Saves stop until the user reloads the file. */
  const fileChanged = ref(false)

  /** The version of the file that this page opened or saved last. Null when the user just picked the file to write to. */
  let knownStamp: string | null = null
  /**
   * Counts the changes to the payload. A save can tell that one came in while it was writing, and a calculation that
   * reads the raw payload can tell when to run again.
   */
  const revision = ref(0)
  let lastSave: Promise<void> = Promise.resolve()
  let openSaves = 0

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

      await _writeBuffer(buffer, fileHandle.value, knownStamp)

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
      await _showPayload(decryptedPayload, buffer)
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

  /** Show the content of a file. An upgraded file is saved at once; without write access it stays marked as changed. */
  async function _showPayload(decrypted: VaultPayload, bytes: ArrayBuffer): Promise<void> {
    const { payload: upgradedPayload, migrated, fromVersion } = normalizePayload(decrypted)
    if (fromVersion < STOCK_RULES_SCHEMA_VERSION) {
      try {
        upgradeStockRecords(upgradedPayload)
      } catch {
        // The file opens with the records it had: a record that the ledger cannot read must not lock the user out.
      }
    }
    knownStamp = fileStamp(bytes)
    fileChanged.value = false
    payload.value = upgradedPayload
    isDirty.value = migrated
    status.value = VaultStatus.UNLOCKED

    if (migrated && fileHandle.value) {
      try {
        await saveVault({ background: true })
      } catch {
        isDirty.value = true
      }
    }
  }

  /**
   * Replace the open data with the file on disk. Changes that were not saved are lost, so ask the user first.
   * A file that has another passphrase now is `locked`: the user opens it with that passphrase.
   */
  async function reloadFile(): Promise<'reloaded' | 'locked'> {
    const handle = fileHandle.value
    const key = _cryptoKey.value
    const salt = _sessionSalt.value
    if (!handle || !key || !salt) throw new Error('No vault file is open.')

    const bytes = await (await handle.getFile()).arrayBuffer()
    const onDisk = parseVaultBuffer(bytes)
    if (onDisk.salt.some((byte, i) => byte !== salt[i])) {
      lockVault()
      lastError.value = 'The passphrase of the file changed. Open the file with its new passphrase.'
      return 'locked'
    }
    const decrypted = await decryptPayload(onDisk.ciphertext, onDisk.iv, key)
    if (fileHandle.value !== handle) return 'locked'
    await _showPayload(decrypted, bytes)
    return 'reloaded'
  }

  /** Download the open data as a second file. The vault file and its unsaved mark stay as they are. Returns the name of the copy. */
  async function saveCopy(): Promise<string> {
    if (!payload.value || !_cryptoKey.value || !_sessionSalt.value) throw new Error('Vault is locked')
    const { iv, ciphertext } = await encryptPayload(toRaw(payload.value), _cryptoKey.value)
    const baseName = (fileHandle.value?.name ?? DEFAULT_FILE_NAME).replace(/\.iFolio$/i, '')
    const name = `${baseName} copy ${todayISO()}.iFolio`
    downloadFile(name, buildVaultBuffer(_sessionSalt.value, iv, ciphertext), 'application/octet-stream')
    return name
  }

  async function setFileHandle(handle: FileSystemFileHandle): Promise<void> {
    fileHandle.value = handle
    knownStamp = null
    fileChanged.value = false
    rememberedFileName.value = handle.name
    if (isHandleStoreAvailable()) {
      await saveHandle(handle).catch(() => {})
    }
  }

  /** Run a save after the one before it: two writes at once can leave the older copy on disk. */
  function _inTurn(save: () => Promise<void>): Promise<void> {
    const next = openSaves === 0 ? save() : lastSave.then(save)
    openSaves++
    lastSave = next.catch(() => {}).finally(() => openSaves--)
    return next
  }

  /**
   * Encrypt and write the payload. When the file handle cannot be written, the file is downloaded instead (not in the background).
   * It throws `VaultFileChangedError`, and writes nothing, when the file on disk is not the version that this page knows.
   */
  function saveVault(options: SaveOptions = {}): Promise<void> {
    return _inTurn(() => _save(options.background ?? false))
  }

  async function _save(background: boolean): Promise<void> {
    if (!payload.value || !_cryptoKey.value) return
    lastError.value = null
    status.value = VaultStatus.SAVING

    const saved = payload.value
    const handle = fileHandle.value
    const stamp = knownStamp
    const isOpen = (): boolean => payload.value === saved
    const previousSavedAt = saved.metadata.lastSavedAt
    try {
      if (!_sessionSalt.value) {
        throw new Error('Session salt not available — please re-open the vault')
      }
      const salt = _sessionSalt.value
      // The time goes into the file, so it is set before the encryption.
      saved.metadata.lastSavedAt = new Date().toISOString()
      const savedRevision = revision.value
      const { iv, ciphertext } = await encryptPayload(toRaw(saved), _cryptoKey.value)
      const buffer = buildVaultBuffer(salt, iv, ciphertext)
      if (background && !isOpen()) return

      await _writeBuffer(buffer, handle, stamp, background ? isOpen : undefined)

      if (!isOpen()) return
      isDirty.value = revision.value !== savedRevision
      status.value = VaultStatus.UNLOCKED
    } catch (err) {
      // The file on disk is the older one: its time stays.
      saved.metadata.lastSavedAt = previousSavedAt
      if (isOpen()) {
        status.value = VaultStatus.UNLOCKED
        lastError.value = err instanceof Error ? err.message : 'Save failed'
      }
      throw err
    }
  }

  function changePassphrase(currentPassphrase: string, nextPassphrase: string): Promise<void> {
    return _inTurn(() => _changePassphrase(currentPassphrase, nextPassphrase))
  }

  async function _changePassphrase(currentPassphrase: string, nextPassphrase: string): Promise<void> {
    if (!payload.value || !_cryptoKey.value || !_sessionSalt.value) {
      throw new Error('Vault is locked')
    }

    lastError.value = null
    status.value = VaultStatus.SAVING

    const saved = payload.value
    const handle = fileHandle.value
    const stamp = knownStamp
    const isOpen = (): boolean => payload.value === saved
    try {
      const currentKey = await deriveKey(currentPassphrase, _sessionSalt.value)

      // Validate the provided current passphrase by decrypting a probe payload.
      const probe = await encryptPayload(toRaw(saved), _cryptoKey.value)
      try {
        await decryptPayload(probe.ciphertext, probe.iv, currentKey)
      } catch {
        throw new Error('Current passphrase is incorrect')
      }

      const nextSalt = randomSalt()
      const nextKey = await deriveKey(nextPassphrase, nextSalt)
      saved.metadata.lastSavedAt = new Date().toISOString()
      const savedRevision = revision.value
      const { iv, ciphertext } = await encryptPayload(toRaw(saved), nextKey)
      const buffer = buildVaultBuffer(nextSalt, iv, ciphertext)

      await _writeBuffer(buffer, handle, stamp)

      if (!isOpen()) return
      _cryptoKey.value = nextKey
      _sessionSalt.value = nextSalt
      isDirty.value = revision.value !== savedRevision
      status.value = VaultStatus.UNLOCKED
    } catch (err) {
      if (isOpen()) {
        status.value = VaultStatus.UNLOCKED
        lastError.value = err instanceof Error ? err.message : 'Passphrase update failed'
      }
      throw err
    }
  }

  function lockVault(): void {
    payload.value = null
    _cryptoKey.value = null
    _sessionSalt.value = null
    fileHandle.value = null
    knownStamp = null
    fileChanged.value = false
    isDirty.value = false
    lastError.value = null
    status.value = VaultStatus.LOCKED
  }

  function markDirty(): void {
    revision.value++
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
    // Intentionally does NOT set isDirty — used for system metadata (e.g. the time of a Sync that changed nothing)
    // that should not trigger the "unsaved changes" indicator.
  }

  /** Access to open a file: write access when the user allows it, else read access. Saving asks for write access again. */
  async function openPermission(handle: FileSystemFileHandle): Promise<HandlePermission> {
    const write = await requestHandlePermission(handle, 'readwrite')
    if (write === 'granted') return write
    // Without write access, read access given earlier still opens the file. Never ask a second time: the user may have dismissed the first question.
    const read = await handle.queryPermission({ mode: 'read' }).catch(() => 'denied' as const)
    return read === 'granted' ? 'granted' : write
  }

  /** `stamp` is the version that was known when the save started: a lock or a reload during the save changes `knownStamp`. */
  async function _assertFileIsKnown(handle: FileSystemFileHandle, stamp: string | null): Promise<void> {
    if (stamp === null) return
    const file = await handle.getFile()
    const isKnown = fileStamp(await file.slice(0, HEADER_BYTES).arrayBuffer()) === stamp
    if (fileHandle.value === handle && knownStamp === stamp) fileChanged.value = !isKnown
    if (!isKnown) throw new VaultFileChangedError()
  }

  /**
   * `isStillOpen` marks a save in the background: it writes nothing once the file is locked, asks for no permission and
   * downloads nothing. A save by hand ends also after a lock, because the user asked for it.
   */
  async function _writeBuffer(buffer: ArrayBuffer, handle: FileSystemFileHandle | null, stamp: string | null, isStillOpen?: () => boolean): Promise<void> {
    const background = isStillOpen !== undefined
    lastSaveDownloaded.value = false
    if (handle) {
      // A refusal ends the handle's use. A missing click (`prompt`) does not: the next click on Save can still ask.
      let keepHandle = false
      let refused = false
      const dropHandle = (): void => {
        if (fileHandle.value === handle) fileHandle.value = null
      }
      try {
        const permission = background ? await handle.queryPermission({ mode: 'readwrite' }) : await requestHandlePermission(handle, 'readwrite')
        if (permission !== 'granted') {
          keepHandle = permission === 'prompt'
          refused = permission === 'denied'
          throw new DOMException(
            keepHandle ? 'The browser needs a click to allow writing to the vault file' : 'Permission denied for vault file handle',
            'NotAllowedError',
          )
        }
        await _assertFileIsKnown(handle, stamp)
        if (isStillOpen && !isStillOpen()) return
        const writable = await handle.createWritable()
        await writable.write(buffer)
        await writable.close()
        if (fileHandle.value === handle) knownStamp = fileStamp(buffer)
        return
      } catch (err) {
        if (err instanceof VaultFileChangedError) throw err
        // A refused handle never works again in this session, so a background save drops it too.
        if (refused) dropHandle()
        if (background) throw err
        const msg = err instanceof Error ? err.message : 'Failed to write to vault file'
        if (keepHandle) {
          lastError.value = `Could not write to the vault file: ${msg}. Click Save to allow it.`
        } else {
          dropHandle()
          lastError.value = `Vault file handle expired: ${msg}. Please re-select your vault file.`
        }
      }
    }

    if (background) throw new Error('No writable vault file handle.')

    lastSaveDownloaded.value = true
    downloadFile(DEFAULT_FILE_NAME, buffer, 'application/octet-stream')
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
    revision,
    lastSaveDownloaded,
    fileChanged,
    fileHandle,
    isUnlocked,
    isSaving,
    hasUnsavedChanges,
    accounts,
    displayPreferences,
    payload,
    createVault,
    openVault,
    reloadFile,
    saveCopy,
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
