import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useVaultStore } from '~/stores/vault.store'
import { VaultStatus } from '~/types/vault'
import { createEmptyPayload } from '~/utils/migrate'
import * as vaultUtils from '~/utils/vault'
import * as handleStore from '~/utils/vaultHandleStore'

type Permission = 'granted' | 'denied' | 'prompt'

/**
 * A file handle that behaves like the browser's: the permission starts as `state`,
 * `requestPermission` needs a click (`clicked`) to ask and then grants `answer`.
 */
function makeHandle(options: { state?: Permission; answer?: Permission; clicked?: boolean } = {}) {
  let state: Permission = options.state ?? 'granted'
  const answer = options.answer ?? 'granted'
  const write = vi.fn().mockResolvedValue(undefined)
  const handle = {
    name: 'folio.iFolio',
    kind: 'file',
    getFile: vi.fn().mockResolvedValue(new File([new ArrayBuffer(8)], 'folio.iFolio')),
    queryPermission: vi.fn(async () => state),
    requestPermission: vi.fn(async () => {
      if (state === 'granted') return 'granted'
      if (!options.clicked) throw new DOMException('User activation is required to request permissions.', 'SecurityError')
      state = answer
      return state
    }),
    createWritable: vi.fn().mockResolvedValue({ write, close: vi.fn().mockResolvedValue(undefined) }),
  }
  return { handle: handle as unknown as FileSystemFileHandle, mock: handle, write, grant: () => (state = 'granted') }
}

function stubDownload() {
  const createObjectURL = vi.fn(() => 'blob:x')
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL: vi.fn() })
  vi.spyOn(document, 'createElement').mockReturnValue({ click: vi.fn() } as unknown as HTMLElement)
  return createObjectURL
}

function mockVaultCrypto() {
  vi.spyOn(vaultUtils, 'deriveKey').mockResolvedValue({} as CryptoKey)
  vi.spyOn(vaultUtils, 'encryptPayload').mockResolvedValue({ iv: new Uint8Array(12), ciphertext: new ArrayBuffer(16) })
  vi.spyOn(vaultUtils, 'buildVaultBuffer').mockReturnValue(new ArrayBuffer(64))
  vi.spyOn(vaultUtils, 'parseVaultBuffer').mockReturnValue({
    iterations: 600_000,
    salt: new Uint8Array(32),
    iv: new Uint8Array(12),
    ciphertext: new ArrayBuffer(16),
  })
  vi.spyOn(vaultUtils, 'decryptPayload').mockResolvedValue(createEmptyPayload())
}

describe('vault file access', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.spyOn(handleStore, 'saveHandle').mockResolvedValue(undefined)
    vi.stubGlobal('indexedDB', {})
    vi.stubGlobal('showOpenFilePicker', vi.fn())
    mockVaultCrypto()
  })

  describe('open', () => {
    it('opens with the permission the browser already holds, without asking', async () => {
      const store = useVaultStore()
      const { handle, mock } = makeHandle({ state: 'granted' })

      await store.openVault(handle, 'pass')

      expect(store.status).toBe(VaultStatus.UNLOCKED)
      expect(mock.requestPermission).not.toHaveBeenCalled()
    })

    it('asks once for write access when it must, and keeps the handle', async () => {
      const store = useVaultStore()
      const { handle, mock } = makeHandle({ state: 'prompt', clicked: true })

      await store.openVault(handle, 'pass')

      expect(mock.requestPermission).toHaveBeenCalledTimes(1)
      expect(mock.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' })
      expect(store.fileHandle).not.toBeNull()
    })

    it('opens read-only, and keeps the handle, when the browser holds only read access and the click has gone', async () => {
      const store = useVaultStore()
      const { handle, mock } = makeHandle({ state: 'granted' })
      mock.queryPermission.mockImplementation(async ({ mode }: { mode: string }) => (mode === 'read' ? 'granted' : 'prompt'))
      mock.requestPermission.mockRejectedValue(new DOMException('User activation is required', 'SecurityError'))

      await store.openVault(handle, 'pass')

      expect(store.status).toBe(VaultStatus.UNLOCKED)
      expect(store.fileHandle).not.toBeNull()
    })

    it('asks no second question when the user dismisses the write question', async () => {
      const store = useVaultStore()
      const { handle, mock } = makeHandle({ state: 'prompt', answer: 'prompt', clicked: true })

      await expect(store.openVault(handle, 'pass')).rejects.toThrow('Permission denied')

      expect(mock.requestPermission).toHaveBeenCalledTimes(1)
      expect(mock.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' })
    })

    it('does not open, and does not keep the handle, when the user refuses access', async () => {
      const store = useVaultStore()
      const { handle } = makeHandle({ state: 'prompt', answer: 'denied', clicked: true })

      await expect(store.openVault(handle, 'pass')).rejects.toThrow('Permission denied')

      expect(store.status).toBe(VaultStatus.LOCKED)
      expect(store.fileHandle).toBeNull()
    })
  })

  describe('reopen from the remembered handle', () => {
    it('asks for write access once with the click, and returns the handle', async () => {
      vi.spyOn(handleStore, 'loadHandle').mockResolvedValue(null)
      const { handle, mock } = makeHandle({ state: 'prompt', clicked: true })
      vi.spyOn(handleStore, 'loadHandle').mockResolvedValue(handle)

      const result = await useVaultStore().tryQuickOpen()

      expect(result).toBe(handle)
      expect(mock.requestPermission).toHaveBeenCalledTimes(1)
      expect(mock.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' })
    })

    it('returns nothing when the user does not allow access', async () => {
      const { handle } = makeHandle({ state: 'prompt', answer: 'denied', clicked: true })
      vi.spyOn(handleStore, 'loadHandle').mockResolvedValue(handle)

      expect(await useVaultStore().tryQuickOpen()).toBeNull()
    })

    it('returns nothing when no handle is stored', async () => {
      vi.spyOn(handleStore, 'loadHandle').mockResolvedValue(null)
      expect(await useVaultStore().tryQuickOpen()).toBeNull()
    })

    it('returns nothing when the browser has no file picker', async () => {
      vi.stubGlobal('showOpenFilePicker', undefined)
      Reflect.deleteProperty(window, 'showOpenFilePicker')
      const load = vi.spyOn(handleStore, 'loadHandle')

      expect(await useVaultStore().tryQuickOpen()).toBeNull()
      expect(load).not.toHaveBeenCalled()
    })
  })

  describe('save', () => {
    async function openedStore(handle: FileSystemFileHandle) {
      const store = useVaultStore()
      await store.openVault(handle, 'pass')
      return store
    }

    it('writes to the file, with no click, when the browser already allows it', async () => {
      const { handle, mock, write } = makeHandle({ state: 'granted' })
      const store = await openedStore(handle)

      await store.saveVault()

      expect(write).toHaveBeenCalledTimes(1)
      expect(mock.requestPermission).not.toHaveBeenCalled()
      expect(store.lastSaveDownloaded).toBe(false)
    })

    it('keeps the handle and downloads nothing when a save has no click and the browser asks (background save)', async () => {
      const { handle, mock, write, grant } = makeHandle({ state: 'granted' })
      const store = await openedStore(handle)
      const createObjectURL = stubDownload()
      mock.queryPermission.mockImplementation(async () => 'prompt')
      mock.requestPermission.mockRejectedValue(new DOMException('User activation is required', 'SecurityError'))

      await expect(store.saveVault({ downloadFallback: false })).rejects.toThrow()

      expect(store.fileHandle).not.toBeNull()
      expect(createObjectURL).not.toHaveBeenCalled()
      expect(write).not.toHaveBeenCalled()
      expect(store.status).toBe(VaultStatus.UNLOCKED)

      // The user clicks Save later: the same handle writes.
      grant()
      mock.queryPermission.mockImplementation(async () => 'granted')
      await store.saveVault()
      expect(write).toHaveBeenCalledTimes(1)
    })

    it('keeps the time of the file on disk when a save cannot write', async () => {
      const { handle, mock } = makeHandle({ state: 'granted' })
      const store = await openedStore(handle)
      store.payload!.metadata.lastSavedAt = '2026-12-01T00:00:00.000Z'
      mock.queryPermission.mockImplementation(async () => 'prompt')
      mock.requestPermission.mockRejectedValue(new DOMException('User activation is required', 'SecurityError'))

      await expect(store.saveVault({ downloadFallback: false })).rejects.toThrow()

      expect(store.payload!.metadata.lastSavedAt).toBe('2026-12-01T00:00:00.000Z')
    })

    it('drops the handle, and downloads nothing, when a background save meets a refusal', async () => {
      const { handle, mock } = makeHandle({ state: 'granted' })
      const store = await openedStore(handle)
      const createObjectURL = stubDownload()
      mock.queryPermission.mockImplementation(async () => 'denied')

      await expect(store.saveVault({ downloadFallback: false })).rejects.toThrow()

      expect(store.fileHandle).toBeNull()
      expect(createObjectURL).not.toHaveBeenCalled()
    })

    it('writes the new save time into the file', async () => {
      const { handle } = makeHandle({ state: 'granted' })
      const store = await openedStore(handle)
      store.payload!.metadata.lastSavedAt = '2026-12-01T00:00:00.000Z'
      const encrypt = vi.spyOn(vaultUtils, 'encryptPayload')

      await store.saveVault()

      const saved = encrypt.mock.calls.at(-1)![0]
      expect(saved.metadata.lastSavedAt).not.toBe('2026-12-01T00:00:00.000Z')
    })

    it('keeps the handle when a save with a download fallback has no click, and tells the user to click Save', async () => {
      const { handle, mock } = makeHandle({ state: 'granted' })
      const store = await openedStore(handle)
      const createObjectURL = stubDownload()
      mock.queryPermission.mockImplementation(async () => 'prompt')
      mock.requestPermission.mockRejectedValue(new DOMException('User activation is required', 'SecurityError'))

      await store.saveVault()

      expect(store.fileHandle).not.toBeNull()
      expect(createObjectURL).toHaveBeenCalledTimes(1)
      expect(store.lastSaveDownloaded).toBe(true)
      expect(store.lastError).toContain('Click Save')
    })

    it('asks with the click of the Save button, and writes', async () => {
      const { handle, mock, write } = makeHandle({ state: 'granted' })
      const store = await openedStore(handle)
      let state: Permission = 'prompt'
      mock.queryPermission.mockImplementation(async () => state)
      mock.requestPermission.mockImplementation(async () => (state = 'granted'))

      await store.saveVault()

      expect(mock.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' })
      expect(write).toHaveBeenCalledTimes(1)
      expect(store.fileHandle).not.toBeNull()
    })

    it('drops the handle and downloads when the user refuses write access', async () => {
      const { handle, mock } = makeHandle({ state: 'granted' })
      const store = await openedStore(handle)
      stubDownload()
      mock.queryPermission.mockImplementation(async () => 'denied')
      mock.requestPermission.mockResolvedValue('denied')

      await store.saveVault()

      expect(store.fileHandle).toBeNull()
      expect(store.lastSaveDownloaded).toBe(true)
      expect(store.lastError).toContain('handle expired')
    })
  })
})
