// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  NativeChatToolCallBlock,
  NativeChatToolResultBlock
} from '#shared/native-chat/native-chat-types'
import { NativeChatToolRunMemberList } from './NativeChatToolRunMemberList'

afterEach(cleanup)

const LONG_COMMAND = `pnpm test --filter checkout ${'--reporter verbose '.repeat(6)}`

function call(
  state: NativeChatToolCallBlock['state'],
  command = LONG_COMMAND
): NativeChatToolCallBlock {
  return {
    type: 'tool-call',
    name: 'Bash',
    input: { command },
    callId: 'call-1',
    state
  }
}

function renderLines(blocks: [NativeChatToolCallBlock, ...NativeChatToolResultBlock[]]) {
  return render(
    <NativeChatToolRunMemberList blocks={blocks} headerBlocks={blocks} openedCommand={undefined} />
  )
}

describe('NativeChatToolRunMemberList running detail', () => {
  it('renders a running call with its detail open and live output shown', () => {
    const running = call('running')
    const result: NativeChatToolResultBlock = {
      type: 'tool-result',
      output: 'live output line',
      callId: 'call-1'
    }
    const { getByRole, container } = renderLines([running, result])
    const trigger = getByRole('button', { name: /pnpm test/ })
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(container.textContent).toContain('live output line')
  })

  it('keeps a settled call closed until the reader opens it', () => {
    const settled = call('completed')
    const { container } = renderLines([settled])
    const trigger = container.querySelector('button[aria-expanded]')
    expect(trigger?.getAttribute('aria-expanded')).toBe('false')
  })
})
