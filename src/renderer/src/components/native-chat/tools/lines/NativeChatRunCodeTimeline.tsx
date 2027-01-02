import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { NativeChatRunCodeTimeline as RunCodeTimeline } from '#shared/native-chat/tools/native-chat-tool-identity'
import { formatToolDuration } from '#shared/native-chat/tools/native-chat-tool-identity'

/** One tool call a code-mode program made, placed on its run-relative timeline. */
function CallBar({
  startMs,
  endMs,
  totalMs
}: {
  startMs: number
  endMs: number
  totalMs: number
}): React.JSX.Element {
  const scale = Math.max(totalMs, 1)
  const left = Math.min(100, (startMs / scale) * 100)
  const width = Math.max(1.5, ((Math.max(endMs, startMs) - startMs) / scale) * 100)
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-y-0 rounded-full bg-chat-foreground/35"
      style={{ left: `${left}%`, width: `${Math.min(width, 100 - left)}%` }}
    />
  )
}

/**
 * A code-mode (`run_code`) program's inner tool calls, drawn on the program's own clock: one row
 * per call with a bar spanning its start..end. Replaces guessing from the JSON blob.
 */
export function NativeChatRunCodeTimeline({
  timeline
}: {
  timeline: RunCodeTimeline
}): React.JSX.Element | null {
  const t = useTranslate()
  if (timeline.calls.length === 0) {
    return null
  }
  const total = Math.max(timeline.elapsedMs, ...timeline.calls.map((call) => call.endMs), 1)
  const shown = timeline.calls.slice(0, 40)
  const hidden = timeline.calls.length - shown.length
  const callsLabel = t('components.native-chat.tool.runCode.calls', '{{value0}} calls', {
    value0: timeline.totalCalls
  })
  const elapsed = formatToolDuration(timeline.elapsedMs, t)
  return (
    <div className="space-y-1.5 rounded-lg border border-chat-code-border bg-chat-code-surface p-2">
      <div className="flex items-center justify-between gap-2 text-xs text-chat-foreground-faint">
        <span>{callsLabel}</span>
        {elapsed ? <span>{elapsed}</span> : null}
      </div>
      <ol className="space-y-1">
        {shown.map((call, index) => (
          <li
            key={`${call.name}-${call.startMs}-${index}`}
            className="grid grid-cols-[minmax(6rem,auto)_1fr] items-center gap-2 text-xs"
          >
            <span className="flex min-w-0 items-baseline gap-1.5">
              <span
                aria-hidden
                className={cn(
                  'size-1.5 shrink-0 self-center rounded-full',
                  call.ok ? 'bg-chat-foreground/50' : 'bg-destructive'
                )}
              />
              <span className="min-w-0 truncate font-mono text-chat-foreground">{call.name}</span>
              {call.summary ? (
                <span className="hidden min-w-0 truncate text-chat-foreground-faint sm:inline">
                  {call.summary}
                </span>
              ) : null}
            </span>
            <span className="relative block h-2 rounded-full bg-chat-foreground/5">
              <CallBar startMs={call.startMs} endMs={call.endMs} totalMs={total} />
            </span>
          </li>
        ))}
      </ol>
      {hidden > 0 ? (
        <p className="text-xs text-chat-foreground-faint">
          {t('components.native-chat.tool.runCode.more', '+{{value0}} more', { value0: hidden })}
        </p>
      ) : null}
    </div>
  )
}
