import { parseAgentSessionProviderLimits } from '../../../shared/agent-session/conversation-context/agent-session-provider-limits'
import type { AcpDialect } from './acp-dialect'
import { genericToolSubagents } from './generic-subagents'

// Its `usage_update` carries the pool's own limits beside the standard window counts.
export const N0SAFE_ACP_DIALECT: AcpDialect = {
  toolSubagents: genericToolSubagents,
  providerLimits: (meta) => {
    if (typeof meta !== 'object' || meta === null) {
      return undefined
    }
    const reported: unknown = Reflect.get(meta, 'n0safe/usage')
    return parseAgentSessionProviderLimits(reported)
  }
}
