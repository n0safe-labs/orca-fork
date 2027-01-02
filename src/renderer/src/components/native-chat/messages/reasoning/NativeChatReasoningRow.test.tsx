// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '#shared/native-chat/native-chat-types'
import {
  NativeChatDisclosureContext,
  type NativeChatDisclosureStore
} from '../disclosure/native-chat-disclosure-store'
import { NativeChatReasoningRow } from './NativeChatReasoningRow'

afterEach(cleanup)

const thought: NativeChatMessage = {
  id: 'thought-1',
  role: 'reasoning',
  blocks: [{ type: 'text', text: 'Checking the live step.' }],
  timestamp: 1,
  source: 'transcript',
  state: 'running'
}

function storeWith(saved: boolean | undefined): NativeChatDisclosureStore {
  return {
    read: (key) => (key === 'reasoning:thought-1' ? saved : undefined),
    write: () => {},
    toolRunMeasurements: new Map(),
    reasoningScroll: new Map()
  }
}

const expanded = (button: HTMLElement): string | null => button.getAttribute('aria-expanded')

describe('NativeChatReasoningRow disclosure', () => {
  it('opens while its turn is working and collapses once the turn settles', () => {
    const view = render(<NativeChatReasoningRow thoughts={[thought]} turnIsWorking />)
    const button = view.getByRole('button')
    expect(expanded(button)).toBe('true')
    view.rerender(<NativeChatReasoningRow thoughts={[thought]} />)
    expect(expanded(button)).toBe('false')
  })

  it('keeps a reader who collapses the row closed while the turn still works', () => {
    const view = render(<NativeChatReasoningRow thoughts={[thought]} turnIsWorking />)
    const button = view.getByRole('button')
    fireEvent.click(button)
    expect(expanded(button)).toBe('false')
    view.rerender(<NativeChatReasoningRow thoughts={[thought]} turnIsWorking />)
    expect(expanded(button)).toBe('false')
  })

  it('lets a stored reader choice win over the working default', () => {
    const view = render(
      <NativeChatDisclosureContext value={storeWith(false)}>
        <NativeChatReasoningRow thoughts={[thought]} turnIsWorking />
      </NativeChatDisclosureContext>
    )
    expect(expanded(view.getByRole('button'))).toBe('false')
  })
})
