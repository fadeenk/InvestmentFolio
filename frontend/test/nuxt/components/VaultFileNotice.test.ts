import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import VaultFileNotice from '~/components/VaultFileNotice.vue'
import { useVaultStore } from '~/stores/vault.store'

const UButton = { props: ['label', 'disabled'], template: '<button :disabled="disabled">{{ label }}</button>' }

function mountNotice() {
  const vault = useVaultStore()
  vault.fileChanged = true
  vault.isDirty = true
  const wrapper = mount(VaultFileNotice, { global: { stubs: { UButton } } })
  const press = async (label: string) => {
    await wrapper
      .findAll('button')
      .find((b) => b.text() === label)!
      .trigger('click')
    await flushPromises()
  }
  return { vault, wrapper, press }
}

describe('VaultFileNotice', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('shows only when the file on disk is newer', async () => {
    const { vault, wrapper } = mountNotice()
    expect(wrapper.text()).toContain('newer on disk')
    expect(wrapper.text()).toContain('Reloading drops the changes made here')

    vault.fileChanged = false
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[data-testid="file-changed"]').exists()).toBe(false)
  })

  it('reloads the file', async () => {
    const { vault, press } = mountNotice()
    vault.reloadFile = vi.fn().mockResolvedValue('reloaded')

    await press('Reload the file')

    expect(vault.reloadFile).toHaveBeenCalledTimes(1)
  })

  it('says so when the file on disk cannot be read', async () => {
    const { vault, wrapper, press } = mountNotice()
    vault.reloadFile = vi.fn().mockRejectedValue(new Error('Not a valid iFolio vault file'))

    await press('Reload the file')

    expect(wrapper.text()).toContain('Could not read the file on disk')
  })

  it('saves a copy and gives its name', async () => {
    const { vault, wrapper, press } = mountNotice()
    vault.saveCopy = vi.fn().mockResolvedValue('sample copy 2026-06-01.iFolio')

    await press('Save a copy')

    expect(wrapper.text()).toContain('sample copy 2026-06-01.iFolio')
  })
})
