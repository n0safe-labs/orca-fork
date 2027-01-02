import { describe, expect, it } from 'vitest'
import { toolCallRunCode } from './acp-tool-call-body'

describe('run_code timeline meta', () => {
  it('parses rawOutput.runCode into the journal field', () => {
    const meta = {
      tool: 'run_code',
      calls: [{ name: 'run_commands', summary: 'sh -c echo hi', ok: true, startMs: 0, endMs: 12 }],
      totalCalls: 3,
      elapsedMs: 42
    }
    expect(toolCallRunCode({ summary: 'x', runCode: meta })).toEqual({
      runCode: { calls: meta.calls, totalCalls: 3, elapsedMs: 42 }
    })
  })

  it('ignores rawOutput without a valid runCode block', () => {
    expect(toolCallRunCode({ summary: 'x' })).toEqual({})
    expect(toolCallRunCode({ runCode: { calls: 'nope' } })).toEqual({})
  })
})
