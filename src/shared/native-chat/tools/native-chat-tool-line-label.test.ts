import { describe, expect, it } from 'vitest'
import { nativeChatToolCategory, nativeChatToolIconName } from './native-chat-tool-icon'
import { nativeChatToolLineLabel } from './native-chat-tool-line-label'
import { nativeChatToolRunClauses } from './native-chat-tool-run-sentence'
import type { NativeChatToolCallBlock, NativeChatToolResultBlock } from '../native-chat-types'

const code = `const files = await tools.read_files({ paths: ['a.ts', 'b.ts'] })
for (const file of files) {
  assert(file.content.length > 0, file.path)
}`

function call(
  input: unknown = { code },
  state: NativeChatToolCallBlock['state'] = 'completed'
): NativeChatToolCallBlock {
  return { type: 'tool-call', name: 'run_code', input, state }
}

function result(isError: boolean): NativeChatToolResultBlock {
  return { type: 'tool-result', output: 'ok\n--- 1 tool call, 12 ms ---', isError }
}

describe('n0safe run_code rows', () => {
  it('classifies the code-mode program as its own code category', () => {
    expect(nativeChatToolCategory('run_code')).toBe('code')
    expect(nativeChatToolIconName('run_code')).toBe('braces')
    expect(nativeChatToolRunClauses([{ name: 'run_code', input: { code } }])).toEqual([
      { category: 'code', count: 1 }
    ])
  })

  it('names the program size instead of its JSON, and opens to the full program in TypeScript', () => {
    expect(nativeChatToolLineLabel(call(), result(false))).toMatchObject({
      verb: 'ranCode',
      target: '4 lines',
      commandDetail: code,
      commandLanguage: 'typescript'
    })
    expect(nativeChatToolLineLabel(call({ code }, 'running'))).toMatchObject({
      verb: 'runningCode',
      target: '4 lines',
      commandDetail: code,
      commandLanguage: 'typescript'
    })
    expect(nativeChatToolLineLabel(call(), result(true))).toMatchObject({
      verb: 'triedRunCode',
      target: '4 lines'
    })
  })
})
