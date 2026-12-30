import { join } from 'node:path'
import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'
import { N0SAFE_ACP_DIALECT } from '../acp/acp-dialects/n0safe-dialect'
import { directoryAccountBinding } from '../acp/launch/acp-account-binding'
import { deliverAppendSystemPromptInstructions } from '../acp/launch/acp-instructions'
import { agentSessionSetupFor } from '../../shared/agent-session/lifecycle/launch/agent-session-setup-commands'
import type { StructuredAgentSessionHistory } from '../native-chat/conversation-adoption/structured-agent-cli-conversations'

const N0SAFE_SESSION_HISTORY: StructuredAgentSessionHistory = {
  rowAgents: [],
  rowSessionId: (link) => link.handle.nativeId,
  parseResumeArgs: () => null
}

export const N0SAFE_LAUNCH_SPEC: AcpLaunchSpec = {
  agent: 'n0safe-harness',
  command: 'n0safe-harness',
  args: () => ['acp'],
  env: {},
  dialect: N0SAFE_ACP_DIALECT,
  loginCommand: agentSessionSetupFor('n0safe-harness')?.loginCommand ?? [],
  account: directoryAccountBinding('N0SAFE_HOME', (homePath) => join(homePath, '.n0safe-harness')),
  installDirectories: ({ homePath }) => [
    join(homePath, '.local', 'bin'),
    join(homePath, '.cargo', 'bin')
  ],
  // The agent advertises session/delete, so a listing session can be removed.
  modelDiscovery: {
    kind: 'session',
    listingNamesConfiguredModel: false,
    persistsOnPrompt: true
  },
  instructions: deliverAppendSystemPromptInstructions,
  transcriptImport: null,
  sessionHistory: N0SAFE_SESSION_HISTORY
}
