import { describe, expect, it } from 'vitest'
import type { NativeChatToolCallBlock } from '../native-chat-types'
import { nativeChatToolLineView } from './native-chat-tool-line-view'

const LONG_COMMAND = `pnpm test --filter checkout ${'--reporter verbose '.repeat(6)}`

describe('nativeChatToolLineView running calls', () => {
  it('opens a running call with no result yet so its command shows while it runs', () => {
    const call: NativeChatToolCallBlock = {
      type: 'tool-call',
      name: 'Bash',
      input: { command: LONG_COMMAND },
      state: 'running'
    }
    const view = nativeChatToolLineView(call, undefined, false)
    expect(view.hasDetail).toBe(true)
    expect(view.label?.commandDetail).toBe(LONG_COMMAND)
    expect(view.body).toBeUndefined()
  })

  it('keeps a settled command with no result openable only when it has a detail', () => {
    const short: NativeChatToolCallBlock = {
      type: 'tool-call',
      name: 'Bash',
      input: { command: 'pnpm test' },
      state: 'completed'
    }
    expect(nativeChatToolLineView(short, undefined, false).hasDetail).toBe(false)
  })
})
