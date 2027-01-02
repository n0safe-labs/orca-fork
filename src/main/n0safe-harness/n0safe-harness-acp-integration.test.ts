import { describe, expect, it } from 'vitest'
import { acpLaunchSpecFor, ACP_LAUNCH_SPECS } from '../agent-acp/acp-launch-registry'
import { STRUCTURED_AGENT_RUNTIME_CATALOG } from '../runtime/agent-session/installation/structured-agent-runtime-metadata'
import { isNativeChatAgent } from '../../shared/agent-launch/permissions/agent-chat-permission-support'
import { BOT_AGENTS } from '../../shared/bots/core/bot-agents'
import { TUI_AGENT_DISPLAY_NAMES } from '../../shared/agent-launch/catalog/tui-agent-display-names'
import { isTuiAgent } from '../../shared/agent-launch/catalog/tui-agent-config'
import { acpVisualsLaunch } from '../acp/launch/acp-visuals-instructions'

describe('n0safe-harness integration', () => {
  it('is a registered native ACP agent with a launch spec', () => {
    expect(isTuiAgent('n0safe-harness')).toBe(true)
    expect(TUI_AGENT_DISPLAY_NAMES['n0safe-harness']).toBe('n0safe-harness')
    const spec = acpLaunchSpecFor('n0safe-harness')
    expect(spec).not.toBeNull()
    expect(spec?.command).toBe('n0safe-harness')
    expect(spec?.args({ fullAccess: false, pluginDirs: [] })).toEqual(['acp'])
    expect(spec?.modelDiscovery.kind).toBe('session')
    expect(ACP_LAUNCH_SPECS.filter((row) => row.agent === 'n0safe-harness')).toHaveLength(1)
  })

  it('appears in the runtime catalog with install directories', () => {
    const entry = STRUCTURED_AGENT_RUNTIME_CATALOG.filter(
      (row) => row.kind === 'acp' && row.spec.agent === 'n0safe-harness'
    )
    expect(entry).toHaveLength(1)
  })

  it('takes inline visuals: grants the scratch folder, the skill and the env var', () => {
    const spec = acpLaunchSpecFor('n0safe-harness')
    expect(spec).not.toBeNull()
    const skill = {
      pluginDir: '/app/resources/native-chat-visuals',
      skillsRoot: '/app/resources/native-chat-visuals/skills'
    }
    const launch = acpVisualsLaunch(spec!, null, { folder: '/state/scratch/chat-1', skill })
    expect(launch.fields.additionalDirectories).toEqual([
      '/state/scratch/chat-1',
      '/app/resources/native-chat-visuals/skills/orca-chat-visuals'
    ])
    expect(launch.applyEnv({}).ORCA_CHAT_SCRATCH_DIR).toBe('/state/scratch/chat-1')
    expect(launch.fields.visualsScratchFolder).toBe('/state/scratch/chat-1')
  })

  it('is a native chat agent and a bot agent', () => {
    expect(isNativeChatAgent('n0safe-harness')).toBe(true)
    expect(BOT_AGENTS).toContain('n0safe-harness')
  })
})
