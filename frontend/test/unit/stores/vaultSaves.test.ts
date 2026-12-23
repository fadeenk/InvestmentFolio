import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useVaultStore } from '~/stores/vault.store'
import { VaultStatus } from '~/types/vault'
import { createEmptyPayload } from '~/utils/migrate'
import * as handleStore from '~/utils/vaultHandleStore'
import { diskFile, readVault, useFastKeys, vaultBytes } from '../../helpers/vaultFile'

const PASS = 'sample-passphrase'

function payloadWith(owner: string) {
  const payload = createEmptyPayload()
  payload.owners = [{ id: 'o1', name: owner }]
  return payload
}

async function opened(owner = 'First') {
  const disk = diskFile(await vaultBytes(payloadWith(owner), PASS))
  const vault = useVaultStore()
  await vault.openVault(disk.handle, PASS)
  return { disk, vault }
}

function rename(vault: ReturnType<typeof useVaultStore>, name: string): void {
  vault.mutatePayload((p) => {
    p.owners[0]!.name = name
  })
}

function catchDownloads(): string[] {
  const names: string[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    names.push(this.download)
  })
  return names
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.restoreAllMocks()
  vi.spyOn(handleStore, 'saveHandle').mockResolvedValue(undefined)
  useFastKeys()
})

describe('a file that changed on disk', () => {
  it.each([
    ['a save by hand', {}],
    ['a background save', { background: true }],
  ])('is not overwritten by %s', async (_name, options) => {
    const { disk, vault } = await opened()
    const downloads = catchDownloads()
    const newer = await vaultBytes(payloadWith('From another computer'), PASS)
    disk.bytes = newer
    rename(vault, 'Edited here')

    await expect(vault.saveVault(options)).rejects.toThrow('changed on disk')

    expect(disk.bytes).toBe(newer)
    expect(disk.writes).toBe(0)
    expect(vault.fileChanged).toBe(true)
    expect(vault.isDirty).toBe(true)
    expect(vault.status).toBe(VaultStatus.UNLOCKED)
    expect(vault.fileHandle).not.toBeNull()
    expect(downloads).toEqual([])
  })

  it('is not overwritten by a new passphrase', async () => {
    const { disk, vault } = await opened()
    const newer = await vaultBytes(payloadWith('From another computer'), PASS)
    disk.bytes = newer

    await expect(vault.changePassphrase(PASS, 'another-passphrase')).rejects.toThrow('changed on disk')

    expect(disk.bytes).toBe(newer)
    expect(vault.fileChanged).toBe(true)
  })

  it('is not overwritten when the user locks the file while a save by hand waits for permission', async () => {
    const { disk, vault } = await opened()
    const downloads = catchDownloads()
    const newer = await vaultBytes(payloadWith('From another computer'), PASS)
    disk.bytes = newer
    rename(vault, 'Edited here')
    disk.whileAsking = async () => vault.lockVault()

    await expect(vault.saveVault()).rejects.toThrow('changed on disk')

    expect(disk.bytes).toBe(newer)
    expect(downloads).toEqual([])
    // The file is locked, so there is nothing to reload.
    expect(vault.fileChanged).toBe(false)
  })

  it('is not overwritten with the older data when the user reloads it while a save waits', async () => {
    const { disk, vault } = await opened()
    const salt = new Uint8Array(disk.bytes.slice(9, 41))
    const newer = await vaultBytes(payloadWith('From another computer'), PASS, salt)
    disk.bytes = newer
    rename(vault, 'Edited here')
    disk.whileAsking = async () => void (await vault.reloadFile())

    await expect(vault.saveVault()).rejects.toThrow('changed on disk')

    expect(disk.bytes).toBe(newer)
    expect(vault.payload!.owners[0]!.name).toBe('From another computer')
    expect(vault.fileChanged).toBe(false)
  })

  it('is told apart from the versions that this page wrote', async () => {
    const { disk, vault } = await opened()

    await vault.saveVault()
    await vault.saveVault()
    await vault.changePassphrase(PASS, 'another-passphrase')
    await vault.saveVault()

    expect(disk.writes).toBe(4)
    expect(vault.fileChanged).toBe(false)
  })

  it('does not stop a save to another file that the user picked', async () => {
    const { disk, vault } = await opened()
    disk.bytes = await vaultBytes(payloadWith('From another computer'), PASS)
    await expect(vault.saveVault()).rejects.toThrow()

    const picked = diskFile(new ArrayBuffer(3))
    await vault.setFileHandle(picked.handle)
    expect(vault.fileChanged).toBe(false)
    await vault.saveVault()

    expect((await readVault(picked.bytes, PASS)).owners[0]!.name).toBe('First')
  })

  it('replaces the open data when the user reloads it, and can be saved again', async () => {
    const { disk, vault } = await opened()
    // The same passphrase and salt: another computer saved the file.
    const salt = new Uint8Array(disk.bytes.slice(9, 41))
    disk.bytes = await vaultBytes(payloadWith('From another computer'), PASS, salt)
    rename(vault, 'Edited here')
    await expect(vault.saveVault()).rejects.toThrow()

    expect(await vault.reloadFile()).toBe('reloaded')

    expect(vault.payload!.owners[0]!.name).toBe('From another computer')
    expect(vault.isDirty).toBe(false)
    expect(vault.fileChanged).toBe(false)
    await vault.saveVault()
    expect(disk.writes).toBe(1)
  })

  it('locks, and says why, when its passphrase changed too', async () => {
    const { disk, vault } = await opened()
    disk.bytes = await vaultBytes(payloadWith('From another computer'), 'another-passphrase')

    expect(await vault.reloadFile()).toBe('locked')

    expect(vault.status).toBe(VaultStatus.LOCKED)
    expect(vault.payload).toBeNull()
    expect(vault.lastError).toContain('new passphrase')
  })

  it('keeps the open data when the file on disk cannot be read', async () => {
    const { disk, vault } = await opened()
    disk.bytes = new ArrayBuffer(5)

    await expect(vault.reloadFile()).rejects.toThrow()

    expect(vault.payload!.owners[0]!.name).toBe('First')
    expect(vault.status).toBe(VaultStatus.UNLOCKED)
  })

  it('stays as it is when the user saves a copy', async () => {
    const { disk, vault } = await opened()
    const downloads = catchDownloads()
    const newer = await vaultBytes(payloadWith('From another computer'), PASS)
    disk.bytes = newer
    rename(vault, 'Edited here')
    await expect(vault.saveVault()).rejects.toThrow()

    const name = await vault.saveCopy()

    expect(downloads).toEqual([name])
    expect(name).toMatch(/^sample copy \d{4}-\d{2}-\d{2}\.iFolio$/)
    expect(disk.bytes).toBe(newer)
    expect(vault.isDirty).toBe(true)
  })
})

describe('a save', () => {
  it('leaves the file marked as unsaved when the user edits a record while the file is written', async () => {
    const { disk, vault } = await opened()
    rename(vault, 'Before the save')
    disk.whileWriting = async () => rename(vault, 'During the save')

    await vault.saveVault()

    expect((await readVault(disk.bytes, PASS)).owners[0]!.name).toBe('Before the save')
    expect(vault.payload!.owners[0]!.name).toBe('During the save')
    expect(vault.isDirty).toBe(true)
  })

  it('waits for the save before it, so the newest data is on disk last', async () => {
    const { disk, vault } = await opened()
    let isWriting = false
    let finishFirst = (): void => {}
    disk.whileWriting = () => {
      isWriting = true
      return new Promise((resolve) => (finishFirst = resolve))
    }
    rename(vault, 'One')
    const first = vault.saveVault()
    await vi.waitFor(() => expect(isWriting).toBe(true))

    disk.whileWriting = async () => {}
    rename(vault, 'Two')
    const second = vault.saveVault()
    await new Promise((resolve) => setTimeout(resolve, 10))
    finishFirst()
    await Promise.all([first, second])

    expect(disk.writes).toBe(2)
    expect((await readVault(disk.bytes, PASS)).owners[0]!.name).toBe('Two')
    expect(vault.isDirty).toBe(false)
  })

  it('stays locked, and still ends, when the user locks the file after a save by hand started', async () => {
    const { disk, vault } = await opened()
    rename(vault, 'Saved, then locked')
    disk.whileWriting = async () => vault.lockVault()

    await vault.saveVault()

    expect(vault.status).toBe(VaultStatus.LOCKED)
    expect(vault.payload).toBeNull()
    expect((await readVault(disk.bytes, PASS)).owners[0]!.name).toBe('Saved, then locked')
  })

  it('writes nothing in the background once the file is locked', async () => {
    const { disk, vault } = await opened()
    rename(vault, 'From a Sync')

    const save = vault.saveVault({ background: true })
    vault.lockVault()
    await save

    expect(disk.writes).toBe(0)
    expect(vault.status).toBe(VaultStatus.LOCKED)
  })

  it('writes nothing in the background when the file is locked while it looks up the permission', async () => {
    const { disk, vault } = await opened()
    rename(vault, 'From a Sync')
    disk.whileAsking = async () => vault.lockVault()

    await vault.saveVault({ background: true })

    expect(disk.writes).toBe(0)
    expect(vault.status).toBe(VaultStatus.LOCKED)
  })

  it('never asks for permission in the background, and downloads nothing', async () => {
    const { disk, vault } = await opened()
    const downloads = catchDownloads()
    rename(vault, 'From a Sync')
    disk.permission = 'prompt'

    await expect(vault.saveVault({ background: true })).rejects.toThrow()

    expect(disk.permissionRequests).toBe(0)
    expect(downloads).toEqual([])
    expect(vault.isDirty).toBe(true)
    expect(vault.fileHandle).not.toBeNull()
  })
})
