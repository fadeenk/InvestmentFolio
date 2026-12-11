import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { useVaultLanding } from '~/composables/useVaultLanding'
import { useVaultStore } from '~/stores/vault.store'
import * as handleStore from '~/utils/vaultHandleStore'

const push = vi.hoisted(() => vi.fn())

vi.mock('#app/composables/router', () => ({ useRouter: () => ({ push }) }))

const handle = { name: 'folio.iFolio' } as unknown as FileSystemFileHandle

function mountLanding() {
  let landing!: ReturnType<typeof useVaultLanding>
  mount(
    defineComponent({
      setup() {
        landing = useVaultLanding()
        return () => null
      },
    }),
  )
  return landing
}

describe('useVaultLanding', () => {
  const pickFile = vi.fn()

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    push.mockReset()
    pickFile.mockReset()
    vi.stubGlobal('showOpenFilePicker', pickFile)
    vi.spyOn(handleStore, 'getMeta').mockReturnValue({ fileName: 'folio.iFolio', lastOpenedAt: '2026-12-01T00:00:00.000Z' })
    vi.spyOn(handleStore, 'isAvailable').mockReturnValue(true)
  })

  it('shows a remembered file the browser must ask about as `expired`, and keeps its name', async () => {
    vi.spyOn(handleStore, 'getHandleStatus').mockResolvedValue('expired')
    const landing = mountLanding()
    await flushPromises()

    expect(landing.rememberedState.value).toBe('expired')
    expect(landing.rememberedFileName.value).toBe('folio.iFolio')
  })

  it('unlocks an expired remembered file by asking the browser for access, not by opening the file picker', async () => {
    vi.spyOn(handleStore, 'getHandleStatus').mockResolvedValue('expired')
    const vault = useVaultStore()
    const quickOpen = vi.spyOn(vault, 'tryQuickOpen').mockResolvedValue(handle)
    const open = vi.spyOn(vault, 'openVault').mockResolvedValue(undefined)
    const landing = mountLanding()
    await flushPromises()

    landing.startFlow('unlock')
    landing.passphrase.value = 'secret-pass'
    await landing.executeFlow()

    expect(quickOpen).toHaveBeenCalledTimes(1)
    expect(pickFile).not.toHaveBeenCalled()
    expect(open).toHaveBeenCalledWith(handle, 'secret-pass')
    expect(push).toHaveBeenCalledWith('/net-worth')
  })

  it('keeps the remembered file when the user does not allow access', async () => {
    vi.spyOn(handleStore, 'getHandleStatus').mockResolvedValue('expired')
    const forget = vi.spyOn(handleStore, 'forgetHandle').mockResolvedValue(undefined)
    const vault = useVaultStore()
    vi.spyOn(vault, 'tryQuickOpen').mockResolvedValue(null)
    const open = vi.spyOn(vault, 'openVault').mockResolvedValue(undefined)
    const landing = mountLanding()
    await flushPromises()

    landing.startFlow('unlock')
    landing.passphrase.value = 'secret-pass'
    await landing.executeFlow()

    expect(forget).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
    expect(landing.rememberedState.value).toBe('expired')
    expect(landing.rememberedFileName.value).toBe('folio.iFolio')
    expect(landing.passphraseError.value).toContain('did not allow access')
  })

  it('forgets the remembered file when its handle is gone, and says so', async () => {
    const status = vi.spyOn(handleStore, 'getHandleStatus').mockResolvedValue('valid')
    const forget = vi.spyOn(handleStore, 'forgetHandle').mockResolvedValue(undefined)
    const vault = useVaultStore()
    vi.spyOn(vault, 'tryQuickOpen').mockResolvedValue(null)
    const landing = mountLanding()
    await flushPromises()
    status.mockResolvedValue('unavailable')

    landing.startFlow('unlock')
    landing.passphrase.value = 'secret-pass'
    await landing.executeFlow()

    expect(forget).toHaveBeenCalledTimes(1)
    expect(landing.rememberedState.value).toBe('none')
    expect(landing.passphraseError.value).toContain('no longer available')
  })

  it('creates a vault as a download when the browser has no save picker', async () => {
    vi.spyOn(handleStore, 'getHandleStatus').mockResolvedValue('unavailable')
    vi.stubGlobal('showSaveFilePicker', undefined)
    const vault = useVaultStore()
    const create = vi.spyOn(vault, 'createVault').mockResolvedValue(undefined)
    const setHandle = vi.spyOn(vault, 'setFileHandle').mockResolvedValue(undefined)
    const landing = mountLanding()
    await flushPromises()

    landing.startFlow('create')
    landing.passphrase.value = 'long-enough-pass'
    landing.passphraseConfirm.value = 'long-enough-pass'
    await landing.executeFlow()

    expect(setHandle).not.toHaveBeenCalled()
    expect(create).toHaveBeenCalledWith('long-enough-pass')
  })

  it('reports that the browser cannot remember files when it has no file picker', async () => {
    vi.spyOn(handleStore, 'getHandleStatus').mockResolvedValue('unavailable')
    vi.spyOn(handleStore, 'isAvailable').mockReturnValue(false)
    const landing = mountLanding()
    await flushPromises()

    expect(landing.pickerSupported.value).toBe(false)
  })
})
