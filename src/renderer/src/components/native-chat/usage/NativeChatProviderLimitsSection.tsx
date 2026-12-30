import { getIntlLocale } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import type { AgentSessionProviderLimits } from '../../../../../shared/agent-session/conversation-context/agent-session-provider-limits'
import {
  nativeChatProviderLimitNotes,
  nativeChatProviderLimitProviders,
  nativeChatProviderLimitRows
} from './native-chat-provider-limit-rows'

/** Minute ticks are enough for a "Resets in 3h 12m" wait. */
const NOW_TICK_MS = 60_000

/** Provider limits an ACP agent reported; nothing at all when it reported none. */
export function NativeChatProviderLimitsSection({
  reports
}: {
  reports: readonly AgentSessionProviderLimits[]
}): React.JSX.Element | null {
  const t = useTranslate()
  const now = useNow(NOW_TICK_MS)
  const rows = nativeChatProviderLimitRows(reports, now, getIntlLocale(), t)
  if (rows.length === 0) {
    return null
  }
  const providers = nativeChatProviderLimitProviders(reports)
  const notes = nativeChatProviderLimitNotes(reports)
  const title = t('components.native-chat.contextUsage.providerLimits', 'Provider limits')
  return (
    <div className="mt-3 border-t border-border pt-3">
      <p className="text-2xs text-muted-foreground">
        {providers === '' ? title : `${title} · ${providers}`}
      </p>
      <ul className="mt-2 space-y-1 text-xs">
        {rows.map((row) => (
          <li key={row.key} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0">
              <span className="block truncate text-foreground">{row.label}</span>
              {row.detail ? (
                <span className="block truncate text-2xs text-muted-foreground">{row.detail}</span>
              ) : null}
            </span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{row.value}</span>
          </li>
        ))}
      </ul>
      {notes ? <p className="mt-2 text-2xs text-muted-foreground">{notes}</p> : null}
    </div>
  )
}
