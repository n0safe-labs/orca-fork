import type { Translate } from '@/i18n/use-translate'
import { formatResetsInCaption } from '@/components/status-bar/usage/usage-reset-caption'
import {
  MAX_AGENT_SESSION_PROVIDER_LIMITS,
  type AgentSessionProviderLimit,
  type AgentSessionProviderLimitUnit,
  type AgentSessionProviderLimits
} from '../../../../../shared/agent-session/conversation-context/agent-session-provider-limits'

export type NativeChatProviderLimitRow = {
  key: string
  provider: string
  label: string
  /** Used and limit in the limit's own unit, e.g. "3/50" or "$1.20/$5.00". */
  value: string
  /** Window and wait, e.g. "day · Resets in 3h". */
  detail: string | null
}

const MS_PER_SECOND = 1000
const CENTS_PER_DOLLAR = 100

function formatLimitValue(unit: AgentSessionProviderLimitUnit, value: number): string {
  if (!Number.isFinite(value)) {
    return '0'
  }
  if (unit === 'cost') {
    return `$${(value / CENTS_PER_DOLLAR).toFixed(2)}`
  }
  return unit === 'percent' ? `${value}%` : String(value)
}

function formatLimitReset(
  limit: AgentSessionProviderLimit,
  now: number,
  intlLocale: string,
  t: Translate
): string {
  const at = limit.resetsAt === undefined ? null : limit.resetsAt * MS_PER_SECOND
  if (at === null || !Number.isFinite(at) || at <= now) {
    return ''
  }
  // Reuse the status bar's localized "resets in 3h 20m"; a passed reset shows nothing here.
  return formatResetsInCaption(at, now, intlLocale, t) ?? ''
}

/** The first rows across the agent's reports, in report order. */
export function nativeChatProviderLimitRows(
  reports: readonly AgentSessionProviderLimits[],
  now: number,
  intlLocale: string,
  t: Translate
): NativeChatProviderLimitRow[] {
  return reports
    .flatMap((report) => report.limits.map((limit) => ({ provider: report.provider, limit })))
    .slice(0, MAX_AGENT_SESSION_PROVIDER_LIMITS)
    .map(({ provider, limit }, index) => {
      const detail = [limit.window, formatLimitReset(limit, now, intlLocale, t)]
        .filter((part): part is string => Boolean(part))
        .join(' · ')
      return {
        key: `${provider}:${limit.id}:${index}`,
        provider,
        label: limit.label,
        value: `${formatLimitValue(limit.unit, limit.used)}/${formatLimitValue(limit.unit, limit.limit)}`,
        detail: detail === '' ? null : detail
      }
    })
}

/** The providers behind those rows, once each. */
export function nativeChatProviderLimitProviders(
  reports: readonly AgentSessionProviderLimits[]
): string {
  return [...new Set(reports.map((report) => report.provider).filter(Boolean))].join(', ')
}

/** The agents' own notes, once each. */
export function nativeChatProviderLimitNotes(
  reports: readonly AgentSessionProviderLimits[]
): string | null {
  const notes = [...new Set(reports.flatMap((report) => report.notes ?? []).filter(Boolean))]
  return notes.length > 0 ? notes.join(' · ') : null
}
