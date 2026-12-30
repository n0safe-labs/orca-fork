// Bound replayed context facts to what live writers can produce.

import * as z from 'zod'
import {
  MAX_CONTEXT_CATEGORIES,
  MAX_CONTEXT_CATEGORY_ID_CHARS,
  MAX_CONTEXT_CATEGORY_NAME_CHARS,
  MAX_CONTEXT_MODEL_ID_CHARS,
  type AgentSessionContextUsage
} from './agent-session-context-usage'
import {
  AgentSessionProviderLimitsSchema,
  MAX_AGENT_SESSION_PROVIDER_LIMITS,
  type AdmissibleAgentSessionProviderLimits
} from './agent-session-provider-limits'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

const TokenCount = lazyZodSchema(() => z.number().finite().nonnegative())
const WindowTokens = lazyZodSchema(() => z.number().finite().positive())
const CapturedAt = lazyZodSchema(() => z.number().finite())
const ModelId = lazyZodSchema(() => z.string().min(1).max(MAX_CONTEXT_MODEL_ID_CHARS))

const TokenUsage = lazyZodSchema(() =>
  z.object({
    inputTokens: TokenCount,
    cacheCreationInputTokens: TokenCount,
    cacheReadInputTokens: TokenCount,
    outputTokens: TokenCount
  })
)

const Used = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('report'),
      model: ModelId,
      usedTokens: TokenCount,
      windowTokens: WindowTokens,
      percentage: z.number().finite(),
      autoCompactAtTokens: TokenCount.optional(),
      categories: z
        .array(
          z.object({
            id: z.string().min(1).max(MAX_CONTEXT_CATEGORY_ID_CHARS).optional(),
            name: z.string().min(1).max(MAX_CONTEXT_CATEGORY_NAME_CHARS),
            tokens: TokenCount,
            deferred: z.literal(true).optional()
          })
        )
        .max(MAX_CONTEXT_CATEGORIES),
      capturedAt: CapturedAt
    }),
    z.object({ kind: z.literal('estimate'), usage: TokenUsage, capturedAt: CapturedAt }),
    z.object({
      kind: z.literal('percentage'),
      percentage: z.number().finite().nonnegative(),
      capturedAt: CapturedAt
    }),
    z.object({ kind: z.literal('unknown'), capturedAt: CapturedAt })
  ])
)

export const AgentSessionContextUsageSchema = lazyZodSchema(() =>
  z.object({
    window: z.object({ tokens: WindowTokens, capturedAt: CapturedAt }).optional(),
    used: Used.optional(),
    limits: z
      .array(AgentSessionProviderLimitsSchema)
      .max(MAX_AGENT_SESSION_PROVIDER_LIMITS)
      .optional()
  })
)

export function isAdmissibleAgentSessionContextUsage(
  value: unknown
): value is AgentSessionContextUsage {
  return AgentSessionContextUsageSchema.validate(value)
}

/** Facts read readonly; the schema validates the mutable arrays a stored row holds. */
export type AdmissibleAgentSessionContextUsage = Omit<AgentSessionContextUsage, 'limits'> & {
  limits?: AdmissibleAgentSessionProviderLimits[]
}

type Admits<T extends true> = T
export type CanonicalContextUsageIsAdmissible = Admits<
  AdmissibleAgentSessionContextUsage extends z.input<typeof AgentSessionContextUsageSchema>
    ? true
    : false
>
