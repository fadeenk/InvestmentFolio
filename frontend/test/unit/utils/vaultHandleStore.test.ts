import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as sut from '~/utils/vaultHandleStore'

describe('vaultHandleStore', () => {
  let db: IDBDatabase
  let dbStore: IDBObjectStore

  const mockHandle = {
    name: 'folio.iFolio',
    kind: 'file' as const,
    getFile: vi.fn(),
    queryPermission: vi.fn(),
    requestPermission: vi.fn(),
    createWritable: vi.fn(),
  }

  beforeEach(() => {
    localStorage.clear()

    const store = new Map<string, unknown>()

    dbStore = {
      put: vi.fn((value: unknown, key: string) => {
        store.set(key, value)
        return {} as IDBRequest
      }),
      get: vi.fn((key: string) => {
        const req = {
          result: store.get(key) ?? null,
          onsuccess: null,
          onerror: null,
        } as unknown as IDBRequest
        setTimeout(() => {
          if (req.onsuccess) (req.onsuccess as () => void)()
        }, 0)
        return req
      }),
      delete: vi.fn((key: string) => {
        store.delete(key)
        return {} as IDBRequest
      }),
    } as unknown as IDBObjectStore

    db = {
      transaction: vi.fn((_storeName: string, _mode?: IDBTransactionMode) => {
        const tx = {
          objectStore: vi.fn(() => dbStore),
          oncomplete: null,
          onerror: null,
        } as unknown as IDBTransaction
        setTimeout(() => {
          if (tx.oncomplete) (tx.oncomplete as () => void)()
        }, 0)
        return tx
      }),
      close: vi.fn(),
    } as unknown as IDBDatabase

    const idbFactory = {
      open: vi.fn(() => {
        const request = {
          result: db,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
        } as unknown as IDBOpenDBRequest
        request.onsuccess = vi.fn()
        setTimeout(() => {
          if (request.onsuccess) (request.onsuccess as () => void)()
        }, 0)
        return request
      }),
    } as unknown as IDBFactory

    vi.stubGlobal('indexedDB', idbFactory)
  })

  it('saveHandle stores a handle in IndexedDB', async () => {
    await sut.saveHandle(mockHandle as unknown as FileSystemFileHandle)
    expect(db.transaction).toHaveBeenCalledWith('handles', 'readwrite')
    expect(dbStore.put).toHaveBeenCalledWith(mockHandle, 'currentHandle')
  })

  it('loadHandle retrieves a stored handle', async () => {
    await sut.saveHandle(mockHandle as unknown as FileSystemFileHandle)
    const result = await sut.loadHandle()
    expect(result).not.toBeNull()
    expect(result!.name).toBe('folio.iFolio')
  })

  it('loadHandle returns null when no handle is stored', async () => {
    const result = await sut.loadHandle()
    expect(result).toBeNull()
  })

  it('saveHandle writes filename to localStorage', async () => {
    await sut.saveHandle(mockHandle as unknown as FileSystemFileHandle)
    expect(localStorage.getItem('ifolio-last-vault-filename')).toBe('folio.iFolio')
  })

  it('forgetHandle deletes handle from IndexedDB', async () => {
    await sut.saveHandle(mockHandle as unknown as FileSystemFileHandle)
    await sut.forgetHandle()
    const result = await sut.loadHandle()
    expect(result).toBeNull()
  })

  it('forgetHandle clears localStorage', async () => {
    await sut.saveHandle(mockHandle as unknown as FileSystemFileHandle)
    await sut.forgetHandle()
    expect(localStorage.getItem('ifolio-last-vault-filename')).toBeNull()
    expect(localStorage.getItem('ifolio-last-vault-opened-at')).toBeNull()
  })

  it('isAvailable returns false when IndexedDB is not supported', () => {
    vi.stubGlobal('indexedDB', undefined)
    vi.stubGlobal('window', {})
    expect(sut.isAvailable()).toBe(false)
  })

  it('getLastFileName returns stored filename', () => {
    localStorage.setItem('ifolio-last-vault-filename', 'test.foli')
    expect(sut.getLastFileName()).toBe('test.foli')
  })

  it('getLastFileName returns null when not set', () => {
    expect(sut.getLastFileName()).toBeNull()
  })

  it('getLastOpenedAt returns stored timestamp', () => {
    localStorage.setItem('ifolio-last-vault-opened-at', '2026-06-15T12:00:00.000Z')
    expect(sut.getLastOpenedAt()).toBe('2026-06-15T12:00:00.000Z')
  })

  describe('requestHandlePermission', () => {
    const asHandle = () => mockHandle as unknown as FileSystemFileHandle

    beforeEach(() => {
      mockHandle.queryPermission.mockReset()
      mockHandle.requestPermission.mockReset()
    })

    it('needs no request, and no click, when access is already granted', async () => {
      mockHandle.queryPermission.mockResolvedValue('granted')
      expect(await sut.requestHandlePermission(asHandle(), 'readwrite')).toBe('granted')
      expect(mockHandle.requestPermission).not.toHaveBeenCalled()
    })

    it('asks the browser when access is not granted', async () => {
      mockHandle.queryPermission.mockResolvedValue('prompt')
      mockHandle.requestPermission.mockResolvedValue('granted')
      expect(await sut.requestHandlePermission(asHandle(), 'readwrite')).toBe('granted')
      expect(mockHandle.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' })
    })

    it('returns `denied` without asking again when the browser already holds a refusal', async () => {
      mockHandle.queryPermission.mockResolvedValue('denied')
      mockHandle.requestPermission.mockRejectedValue(new DOMException('User activation is required', 'SecurityError'))
      expect(await sut.requestHandlePermission(asHandle(), 'readwrite')).toBe('denied')
      expect(mockHandle.requestPermission).not.toHaveBeenCalled()
    })

    it('returns `denied` when the user refuses', async () => {
      mockHandle.queryPermission.mockResolvedValue('prompt')
      mockHandle.requestPermission.mockResolvedValue('denied')
      expect(await sut.requestHandlePermission(asHandle(), 'read')).toBe('denied')
    })

    it('returns `prompt`, and does not throw, when the browser wants a click and none is recent', async () => {
      mockHandle.queryPermission.mockResolvedValue('prompt')
      mockHandle.requestPermission.mockRejectedValue(new DOMException('User activation is required', 'SecurityError'))
      expect(await sut.requestHandlePermission(asHandle(), 'readwrite')).toBe('prompt')
    })

    it('throws any other error', async () => {
      mockHandle.queryPermission.mockResolvedValue('prompt')
      mockHandle.requestPermission.mockRejectedValue(new DOMException('gone', 'NotFoundError'))
      await expect(sut.requestHandlePermission(asHandle(), 'readwrite')).rejects.toThrow('gone')
    })
  })

  describe('getHandleStatus', () => {
    beforeEach(() => {
      vi.stubGlobal('window', { showOpenFilePicker: vi.fn() })
      mockHandle.queryPermission.mockReset()
    })

    it('is `valid` when the browser still allows writing', async () => {
      await sut.saveHandle(mockHandle as unknown as FileSystemFileHandle)
      mockHandle.queryPermission.mockResolvedValue('granted')
      expect(await sut.getHandleStatus()).toBe('valid')
      expect(mockHandle.queryPermission).toHaveBeenCalledWith({ mode: 'readwrite' })
    })

    it('is `expired` when the browser asks again after a restart', async () => {
      await sut.saveHandle(mockHandle as unknown as FileSystemFileHandle)
      mockHandle.queryPermission.mockResolvedValue('prompt')
      expect(await sut.getHandleStatus()).toBe('expired')
    })

    it('is `unavailable` when no handle is stored', async () => {
      expect(await sut.getHandleStatus()).toBe('unavailable')
    })

    it('is `unavailable` without the file picker', async () => {
      vi.stubGlobal('window', {})
      expect(await sut.getHandleStatus()).toBe('unavailable')
    })
  })

  it('saveHandle remembers no file name when the handle cannot be stored', async () => {
    dbStore.put = vi.fn(() => {
      throw new DOMException('could not be cloned', 'DataCloneError')
    }) as unknown as IDBObjectStore['put']
    await expect(sut.saveHandle(mockHandle as unknown as FileSystemFileHandle)).rejects.toThrow('could not be cloned')
    expect(localStorage.getItem('ifolio-last-vault-filename')).toBeNull()
  })
})
