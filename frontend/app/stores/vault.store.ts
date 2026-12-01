import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { VaultPayload, Account, DisplayPreferences } from '@/types/vault'
import { VaultStatus } from '@/types/vault'
import { CostBasisMethod, Theme, DateFormat, TimeRange } from '@/types/enums'
import { deriveKey, randomSalt, encryptPayload, decryptPayload, buildVaultBuffer, parseVaultBuffer } from '@/utils/vault'
import { backfillClosedLots } from '@/utils/ledger'
import { accountsOf } from '@/utils/accounts'
import { DEFAULT_OWNER_NAME, SCHEMA_VERSION, createOwner, normalizePayload } from '@/utils/migrate'
import { saveHandle, loadHandle, forgetHandle as clearPersistedHandle, getLastFileName, isAvailable as isHandleStoreAvailable } from '@/utils/vaultHandleStore'

function createDefaultPayload(): VaultPayload {
  const now = new Date().toISOString()
  return {
    schemaVersion: SCHEMA_VERSION,
    createdAt: now,
    lastSyncedAt: null,
    owners: [createOwner(DEFAULT_OWNER_NAME)],
    assets: [],
    debts: [],
    valuations: [],
    transactions: [],
    positions: [],
    taxLots: [],
    closedLots: [],
    dividends: [],
    priceHistory: {},
    lastSyncSummary: null,
    googleSheetsClientId: '',
    metadata: {
      displayPreferences: {
        theme: Theme.SYSTEM,
        currencyFormat: 'USD',
        dateFormat: DateFormat.MM_DD_YYYY,
        defaultAccountFilter: null,
        defaultCostBasisMethod: CostBasisMethod.FIFO,
        defaultTimeRange: TimeRange.YTD,
      },
      costBasisMethodByAccount: {},
      lastSavedAt: null,
    },
  }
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
      const newPayload = createDefaultPayload()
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
      } else {
        fileHandle.value = input
        const permission = await input.requestPermission({ mode: 'readwrite' })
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
      upgradedPayload.closedLots ??= []
      upgradedPayload.googleSheetsClientId ??= ''
      if (upgradedPayload.closedLots.length === 0 && upgradedPayload.taxLots.some((l) => !l.isOpen)) {
        backfillClosedLots(upgradedPayload)
      }
      payload.value = upgradedPayload
      isDirty.value = migrated
      status.value = VaultStatus.UNLOCKED

      // An upgraded file is saved at once. Without a file handle the user saves it (the file stays marked as changed).
      if (migrated && fileHandle.value) {
        try {
          await saveVault()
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

  async function saveVault(): Promise<void> {
    if (!payload.value || !_cryptoKey.value) return
    lastError.value = null
    status.value = VaultStatus.SAVING

    try {
      if (!_sessionSalt.value) {
        throw new Error('Session salt not available — please re-open the vault')
      }
      const salt = _sessionSalt.value
      const { iv, ciphertext } = await encryptPayload(payload.value, _cryptoKey.value)
      const buffer = buildVaultBuffer(salt, iv, ciphertext)

      payload.value.metadata.lastSavedAt = new Date().toISOString()
      await _writeBuffer(buffer)

      isDirty.value = false
      status.value = VaultStatus.UNLOCKED
    } catch (err) {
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

  async function _writeBuffer(buffer: ArrayBuffer): Promise<void> {
    if (fileHandle.value) {
      try {
        const permission = await fileHandle.value.requestPermission({ mode: 'readwrite' })
        if (permission !== 'granted') {
          throw new DOMException('Permission denied for vault file handle', 'NotAllowedError')
        }
        const writable = await fileHandle.value.createWritable()
        await writable.write(buffer)
        await writable.close()
        return
      } catch (err) {
        fileHandle.value = null
        const msg = err instanceof Error ? err.message : 'Failed to write to vault file'
        lastError.value = `Vault file handle expired: ${msg}. Please re-select your vault file.`
      }
    }

    const blob = new Blob([buffer], { type: 'application/octet-stream' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'folio.iFolio'
    a.click()
    URL.revokeObjectURL(url)
  }

  async function tryQuickOpen(): Promise<FileSystemFileHandle | null> {
    if (!isHandleStoreAvailable()) return null
    const handle = await loadHandle()
    if (!handle) return null
    const permission = await handle.queryPermission({ mode: 'read' })
    if (permission === 'granted') return handle
    const result = await handle.requestPermission({ mode: 'read' })
    return result === 'granted' ? handle : null
  }

  return {
    status,
    lastError,
    isDirty,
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
