import { readonly, ref, onMounted } from 'vue'
import { useRouter } from '#imports'
import { useVaultStore } from '~/stores/vault.store'
import { getMeta, getHandleStatus, isAvailable } from '~/utils/vaultHandleStore'

export type LandingFlow = 'idle' | 'unlock' | 'open' | 'create'
export type RememberedState = 'none' | 'valid' | 'expired'

export function useVaultLanding() {
  const vault = useVaultStore()
  const router = useRouter()

  const flow = ref<LandingFlow>('idle')
  const rememberedState = ref<RememberedState>('none')
  const rememberedFileName = ref<string | null>(null)
  const rememberedOpenedAt = ref<string | null>(null)
  const passphrase = ref('')
  const passphraseConfirm = ref('')
  const passphraseError = ref('')
  const isBusy = ref(false)
  // True until the browser is known: the page is prerendered, and a note must not flash in or cause a hydration mismatch.
  const pickerSupported = ref(true)

  async function determineRememberedState() {
    const meta = getMeta()
    if (!meta) {
      rememberedState.value = 'none'
      rememberedFileName.value = null
      rememberedOpenedAt.value = null
      return
    }
    rememberedFileName.value = meta.fileName
    rememberedOpenedAt.value = meta.lastOpenedAt

    const status = await getHandleStatus()
    if (status === 'valid') {
      rememberedState.value = 'valid'
    } else if (status === 'expired') {
      rememberedState.value = 'expired'
    } else {
      rememberedState.value = 'none'
    }
  }

  function startFlow(type: LandingFlow) {
    if (type === 'idle') return
    flow.value = type
    passphraseError.value = ''
  }

  function cancelFlow() {
    flow.value = 'idle'
    passphrase.value = ''
    passphraseConfirm.value = ''
    passphraseError.value = ''
  }

  async function executeFlow() {
    if (flow.value === 'create') {
      if (passphrase.value.length < 8) {
        passphraseError.value = 'Passphrase must be at least 8 characters'
        return
      }
      if (passphrase.value !== passphraseConfirm.value) {
        passphraseError.value = 'Passphrases do not match'
        return
      }
    } else if (!passphrase.value) {
      passphraseError.value = 'Enter your vault passphrase'
      return
    }

    isBusy.value = true
    passphraseError.value = ''

    try {
      if (flow.value === 'create') {
        // Without the file picker (some browsers, Brave among them, switch it off) the vault is a download.
        if (typeof window.showSaveFilePicker === 'function') {
          const handle = await window.showSaveFilePicker({
            suggestedName: 'folio.iFolio',
            types: [
              {
                description: 'iFolio Vault',
                accept: { 'application/octet-stream': ['.iFolio'] },
              },
            ],
          })
          await vault.setFileHandle(handle)
        }
        await vault.createVault(passphrase.value)
        navigateAfterUnlock()
      } else if (flow.value === 'open') {
        const supportsPicker = isAvailable()
        if (supportsPicker) {
          const [handle] = await window.showOpenFilePicker({
            types: [
              {
                description: 'iFolio Vault',
                accept: { 'application/octet-stream': ['.iFolio'] },
              },
            ],
          })
          if (!handle) return
          await vault.openVault(handle, passphrase.value)
        } else {
          const input = document.createElement('input')
          input.type = 'file'
          input.accept = '.iFolio'
          input.click()
          const file = await new Promise<File | null>((resolve) => {
            input.onchange = () => resolve(input.files?.[0] ?? null)
          })
          if (!file) return
          await vault.openVault(file, passphrase.value)
        }
        navigateAfterUnlock()
      } else if (flow.value === 'unlock') {
        // `expired` only means the browser asks for access again after a restart: ask it for the remembered file.
        const handle = await vault.tryQuickOpen()
        if (!handle) {
          await determineRememberedState()
          if (rememberedState.value === 'none') {
            forgetVault()
            passphraseError.value = 'The remembered vault file is no longer available. Select it again.'
          } else {
            passphraseError.value = 'The browser did not allow access to the vault file. Allow it, or choose the file again.'
            flow.value = 'idle'
          }
          return
        }
        await vault.openVault(handle, passphrase.value)
        navigateAfterUnlock()
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      if (vault.lastError) passphraseError.value = vault.lastError
    } finally {
      isBusy.value = false
    }
  }

  function navigateAfterUnlock() {
    router.push('/net-worth')
  }

  function forgetVault() {
    vault.forgetHandle()
    rememberedFileName.value = null
    rememberedOpenedAt.value = null
    rememberedState.value = 'none'
    flow.value = 'idle'
    passphrase.value = ''
    passphraseConfirm.value = ''
    passphraseError.value = ''
  }

  onMounted(async () => {
    pickerSupported.value = isAvailable()
    await determineRememberedState()
  })

  return {
    flow: readonly(flow),
    rememberedState: readonly(rememberedState),
    rememberedFileName: readonly(rememberedFileName),
    rememberedOpenedAt: readonly(rememberedOpenedAt),
    passphrase,
    passphraseConfirm,
    passphraseError,
    isBusy: readonly(isBusy),
    pickerSupported: readonly(pickerSupported),
    startFlow,
    cancelFlow,
    executeFlow,
    forgetVault,
  }
}
