// Provider usage limits an agent reports beside its context usage; facts only, panels format them.

import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export type AgentSessionProviderLimitScope =
  | { scope: 'provider' }
  | { scope: 'group'; name: string }
  | { scope: 'model'; model: string }

export type AgentSessionProviderLimitUnit = 'requests' | 'tokens' | 'cost' | 'percent'

export type AgentSessionProviderLimit = {
  id: string
  label: string
  scope: AgentSessionProviderLimitScope
  unit: AgentSessionProviderLimitUnit
  used: number
  limit: number
  remaining?: number
  /** Unix seconds. */
  resetsAt?: number
  window?: string
  source?: string
}

export type AgentSessionProviderLimits = {
  provider: string
  /** Unix seconds. */
  fetchedAt: number
  limits: readonly AgentSessionProviderLimit[]
  notes?: readonly string[]
}

/** The same facts with the mutable arrays Zod validates. */
export type AdmissibleAgentSessionProviderLimits = Omit<
  AgentSessionProviderLimits,
  'limits' | 'notes'
> & {
  limits: AgentSessionProviderLimit[]
  notes?: string[]
}

export const MAX_AGENT_SESSION_PROVIDER_LIMITS = 8
/** Journal row reservation for a full report list: 2 KiB per admitted report. */
export const MAX_AGENT_SESSION_PROVIDER_LIMITS_JSON_BYTES =
  MAX_AGENT_SESSION_PROVIDER_LIMITS * 2 * 1024
const MAX_PROVIDER_CHARS = 64
const MAX_LIMIT_ID_CHARS = 128
const MAX_LIMIT_LABEL_CHARS = 200
const MAX_LIMIT_SCOPE_NAME_CHARS = 200
const MAX_LIMIT_WINDOW_CHARS = 32
const MAX_LIMIT_SOURCE_CHARS = 128
const MAX_LIMIT_NOTES = 8
const MAX_LIMIT_NOTE_CHARS = 200

const LimitScopeSchema = lazyZodSchema(() =>
  z.discriminatedUnion('scope', [
    z.object({ scope: z.literal('provider') }),
    z.object({
      scope: z.literal('group'),
      name: z.string().min(1).max(MAX_LIMIT_SCOPE_NAME_CHARS)
    }),
    z.object({
      scope: z.literal('model'),
      model: z.string().min(1).max(MAX_LIMIT_SCOPE_NAME_CHARS)
    })
  ])
)

const LimitUnitSchema = lazyZodSchema(() => z.enum(['requests', 'tokens', 'cost', 'percent']))

const ProviderLimitSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(MAX_LIMIT_ID_CHARS),
    label: z.string().min(1).max(MAX_LIMIT_LABEL_CHARS),
    scope: LimitScopeSchema,
    unit: LimitUnitSchema,
    used: z.number(),
    limit: z.number(),
    remaining: z.number().optional(),
    resetsAt: z.number().optional(),
    // The wire's own spelling of the same fact.
    resets_at: z.number().optional(),
    window: z.string().min(1).max(MAX_LIMIT_WINDOW_CHARS).optional(),
    source: z.string().min(1).max(MAX_LIMIT_SOURCE_CHARS).optional()
  })
)

export const AgentSessionProviderLimitsSchema = lazyZodSchema(() =>
  z.object({
    provider: z.string().min(1).max(MAX_PROVIDER_CHARS),
    fetchedAt: z.number().optional(),
    fetched_at: z.number().optional(),
    limits: z.array(ProviderLimitSchema).max(MAX_AGENT_SESSION_PROVIDER_LIMITS),
    notes: z.array(z.string().min(1).max(MAX_LIMIT_NOTE_CHARS)).max(MAX_LIMIT_NOTES).optional()
  })
)

type ParsedLimit = z.infer<typeof ProviderLimitSchema>
type ParsedReport = z.infer<typeof AgentSessionProviderLimitsSchema>

function toProviderLimit({
  resetsAt,
  resets_at,
  ...limit
}: ParsedLimit): AgentSessionProviderLimit {
  const reset = resetsAt ?? resets_at
  return { ...limit, ...(reset === undefined ? {} : { resetsAt: reset }) }
}

/** The wire names the unix second keys in snake case; stored rows keep them camel case. */
function toProviderLimits({
  fetchedAt,
  fetched_at,
  limits,
  ...report
}: ParsedReport): AgentSessionProviderLimits {
  return { ...report, fetchedAt: fetchedAt ?? fetched_at ?? 0, limits: limits.map(toProviderLimit) }
}

function isUsableLimit(limit: AgentSessionProviderLimit): boolean {
  return (
    Number.isFinite(limit.used) &&
    Number.isFinite(limit.limit) &&
    limit.used >= 0 &&
    limit.limit >= 0
  )
}

/** Validated reports, unusable ones dropped; undefined when nothing survives or the value is malformed. */
export function parseAgentSessionProviderLimits(
  value: unknown
): AgentSessionProviderLimits[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }
  const reports: AgentSessionProviderLimits[] = []
  for (const entry of value) {
    const parsed = AgentSessionProviderLimitsSchema.safeParse(entry)
    if (!parsed.success) {
      continue
    }
    const report = toProviderLimits(parsed.data)
    const usable = report.limits.filter(isUsableLimit)
    if (usable.length === 0) {
      continue
    }
    reports.push({ ...report, limits: usable })
    if (reports.length === MAX_AGENT_SESSION_PROVIDER_LIMITS) {
      break
    }
  }
  return reports.length > 0 ? reports : undefined
}

function sameScope(
  left: AgentSessionProviderLimitScope,
  right: AgentSessionProviderLimitScope
): boolean {
  if (left.scope !== right.scope) {
    return false
  }
  if (left.scope === 'group' && right.scope === 'group') {
    return left.name === right.name
  }
  if (left.scope === 'model' && right.scope === 'model') {
    return left.model === right.model
  }
  return true
}

function sameLimit(left: AgentSessionProviderLimit, right: AgentSessionProviderLimit): boolean {
  return (
    left.id === right.id &&
    left.label === right.label &&
    left.unit === right.unit &&
    left.used === right.used &&
    left.limit === right.limit &&
    left.remaining === right.remaining &&
    left.resetsAt === right.resetsAt &&
    left.window === right.window &&
    left.source === right.source &&
    sameScope(left.scope, right.scope)
  )
}

function sameNotes(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined
): boolean {
  if (left === right) {
    return true
  }
  if (!left || !right || left.length !== right.length) {
    return false
  }
  return left.every((note, index) => note === right[index])
}

/** True when both carry the same limits facts (ignore `fetchedAt`) — used to dedupe emissions. */
export function sameAgentSessionProviderLimits(
  left: readonly AgentSessionProviderLimits[] | undefined,
  right: readonly AgentSessionProviderLimits[] | undefined
): boolean {
  if (left === right) {
    return true
  }
  if (!left || !right || left.length !== right.length) {
    return false
  }
  return left.every((report, index) => {
    const other = right[index]
    return (
      other !== undefined &&
      report.provider === other.provider &&
      report.limits.length === other.limits.length &&
      report.limits.every((limit, limitIndex) => {
        const counterpart = other.limits[limitIndex]
        return counterpart !== undefined && sameLimit(limit, counterpart)
      }) &&
      sameNotes(report.notes, other.notes)
    )
  })
}
