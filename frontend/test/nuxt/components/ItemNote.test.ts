import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ItemNote from '~/components/ItemNote.vue'

const stubs = {
  UPopover: { template: '<div><slot /><slot name="content" /></div>' },
  UButton: { template: '<button />' },
}

function mountNote(note: string) {
  return mount(ItemNote, { props: { name: 'Sample house', note }, global: { stubs } })
}

describe('note of an item', () => {
  it.each([
    ['an empty note', ''],
    ['a note of spaces and empty lines', ' \n '],
  ])('shows nothing for %s', (_name, note) => {
    const wrapper = mountNote(note)

    expect(wrapper.find('button').exists()).toBe(false)
    expect(wrapper.text()).toBe('')
  })

  it('shows a button with the name of the item, and the text of the note', () => {
    const wrapper = mountNote('Roof replaced in 2024')

    expect(wrapper.get('button').attributes('aria-label')).toBe('Note: Sample house')
    expect(wrapper.get('[data-testid="item-note"]').element.textContent).toBe('Roof replaced in 2024')
  })

  it('keeps the line breaks and spaces of the note', () => {
    const note = 'First line\n\n  Third line, indented\nFourth line'
    const box = mountNote(note).get('[data-testid="item-note"]')

    expect(box.element.textContent).toBe(note)
    expect(box.classes()).toContain('whitespace-pre-wrap')
  })

  it('shows HTML in a note as the characters that the user typed', () => {
    const box = mountNote('<b>x</b>').get('[data-testid="item-note"]')

    expect(box.element.textContent).toBe('<b>x</b>')
    expect(box.element.children).toHaveLength(0)
  })
})
