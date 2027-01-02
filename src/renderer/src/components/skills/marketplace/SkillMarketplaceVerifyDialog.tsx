import { useEffect, useMemo, useState } from 'react'
import { Download, Loader2, ShieldAlert, ShieldCheck } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type {
  SkillMarketplaceEntry,
  SkillMarketplaceEntryRef,
  SkillMarketplaceFinding,
  SkillMarketplaceVerifyResult
} from '#shared/skills/marketplace/skill-marketplace'
import {
  formatMarketplaceCount,
  marketplaceProviderLabel,
  marketplaceSeverityLabel
} from './skill-marketplace-copy'

function entryRef(entry: SkillMarketplaceEntry): SkillMarketplaceEntryRef {
  return {
    provider: entry.provider,
    id: entry.id,
    owner: entry.owner,
    name: entry.name,
    skillPath: entry.skillPath,
    latestVersion: entry.latestVersion
  }
}

function severityVariant(
  severity: SkillMarketplaceFinding['severity']
): 'destructive' | 'outline' | 'secondary' {
  if (severity === 'critical') {
    return 'destructive'
  }
  return severity === 'warning' ? 'outline' : 'secondary'
}

export function SkillMarketplaceVerifyDialog({
  entry,
  installing,
  onClose,
  onInstall
}: {
  entry: SkillMarketplaceEntry | null
  installing: boolean
  onClose: () => void
  onInstall: (entry: SkillMarketplaceEntry) => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const [report, setReport] = useState<SkillMarketplaceVerifyResult | null>(null)
  const [loading, setLoading] = useState(false)
  const entryKey = entry ? `${entry.provider}:${entry.id}` : null

  useEffect(() => {
    if (!entry) {
      setReport(null)
      return
    }
    let active = true
    setLoading(true)
    setReport(null)
    void window.api.skills
      .marketplaceVerify(entryRef(entry))
      .then((next) => {
        if (active) {
          setReport(next)
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setReport({
            entry,
            skillMd: '',
            skillMdTruncated: false,
            frontmatter: { name: null, description: null },
            files: [],
            totalBytes: 0,
            findings: [],
            verified: false,
            error: error instanceof Error ? error.message : 'verify-failed'
          })
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [entry, entryKey])

  const findings = useMemo(() => report?.findings ?? [], [report])
  const risky = findings.some((finding) => finding.severity !== 'info')

  return (
    <Dialog open={entry !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent size="form" className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {entry?.displayName ??
              t('auto.components.skills.SkillMarketplace.verifyTitle', 'Verify skill')}
          </DialogTitle>
          <DialogDescription>
            {entry ? `${marketplaceProviderLabel(entry.provider, t)} · ${entry.owner}` : ''}
          </DialogDescription>
        </DialogHeader>
        {loading ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" />
            {t(
              'auto.components.skills.SkillMarketplace.verifying',
              'Fetching SKILL.md and scanning…'
            )}
          </p>
        ) : report ? (
          <div className="space-y-3 text-xs">
            {report.error ? (
              <p className="text-destructive wrap-anywhere" role="alert">
                {report.error}
              </p>
            ) : null}
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
              <dt className="text-muted-foreground">
                {t('auto.components.skills.SkillMarketplace.fieldName', 'Name')}
              </dt>
              <dd className="truncate">{report.frontmatter.name ?? report.entry.name}</dd>
              <dt className="text-muted-foreground">
                {t('auto.components.skills.SkillMarketplace.fieldDescription', 'Description')}
              </dt>
              <dd className="wrap-anywhere">
                {report.frontmatter.description ?? report.entry.description ?? '—'}
              </dd>
              <dt className="text-muted-foreground">
                {t('auto.components.skills.SkillMarketplace.fieldStats', 'Stats')}
              </dt>
              <dd>
                {[
                  report.entry.stats.downloads !== null
                    ? `${formatMarketplaceCount(report.entry.stats.downloads, intlLocale)} ↓`
                    : null,
                  report.entry.stats.stars !== null
                    ? `${formatMarketplaceCount(report.entry.stats.stars, intlLocale)} ★`
                    : null,
                  report.entry.latestVersion ? `v${report.entry.latestVersion}` : null
                ]
                  .filter(Boolean)
                  .join(' · ') || '—'}
              </dd>
              <dt className="text-muted-foreground">
                {t('auto.components.skills.SkillMarketplace.fieldSource', 'Source')}
              </dt>
              <dd className="truncate font-mono text-2xs">
                {report.entry.url || `${report.entry.owner}/${report.entry.name}`}
              </dd>
              <dt className="text-muted-foreground">
                {t('auto.components.skills.SkillMarketplace.fieldFiles', 'Files')}
              </dt>
              <dd>
                {t(
                  'auto.components.skills.SkillMarketplace.fileCount',
                  '{{count}} files · {{size}} KB',
                  {
                    count: report.files.length,
                    size: Math.round(report.totalBytes / 1024)
                  }
                )}
              </dd>
            </dl>
            <section
              aria-label={t('auto.components.skills.SkillMarketplace.findingsTitle', 'Safety scan')}
            >
              <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-medium">
                {risky ? (
                  <ShieldAlert className="size-3.5 text-destructive" />
                ) : (
                  <ShieldCheck className="size-3.5 text-muted-foreground" />
                )}
                {risky
                  ? t(
                      'auto.components.skills.SkillMarketplace.findingsRisky',
                      'Review before install'
                    )
                  : t(
                      'auto.components.skills.SkillMarketplace.findingsClean',
                      'No risky patterns found'
                    )}
              </h3>
              {findings.length > 0 ? (
                <ul className="space-y-1">
                  {findings.map((finding) => (
                    <li
                      key={`${finding.code}:${finding.file ?? ''}:${finding.line ?? ''}:${finding.excerpt ?? ''}`}
                      className="flex items-start gap-2"
                    >
                      <Badge variant={severityVariant(finding.severity)}>
                        {marketplaceSeverityLabel(finding.severity, t)}
                      </Badge>
                      <span className="min-w-0 flex-1 wrap-anywhere">
                        {finding.message}
                        {finding.file ? (
                          <span className="text-muted-foreground">
                            {' '}
                            · {finding.file}
                            {finding.line ? `:${finding.line}` : ''}
                          </span>
                        ) : null}
                        {finding.excerpt ? (
                          <span className="mt-0.5 block truncate font-mono text-2xs text-muted-foreground">
                            {finding.excerpt}
                          </span>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground">
                  {t(
                    'auto.components.skills.SkillMarketplace.noFindings',
                    'No shell, network, or credential patterns were detected.'
                  )}
                </p>
              )}
            </section>
            <section
              aria-label={t('auto.components.skills.SkillMarketplace.skillMdTitle', 'SKILL.md')}
            >
              <h3 className="mb-1.5 text-xs font-medium">
                {t('auto.components.skills.SkillMarketplace.skillMdTitle', 'SKILL.md')}
                {report.skillMdTruncated ? (
                  <span className="ml-2 font-normal text-muted-foreground">
                    {t('auto.components.skills.SkillMarketplace.truncated', 'truncated')}
                  </span>
                ) : null}
              </h3>
              <pre className="scrollbar-sleek max-h-64 overflow-auto rounded-md border border-border bg-muted/30 p-2 font-mono text-2xs whitespace-pre-wrap wrap-anywhere">
                {report.skillMd ||
                  t('auto.components.skills.SkillMarketplace.emptySkillMd', 'No SKILL.md content.')}
              </pre>
            </section>
          </div>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('auto.components.skills.SkillMarketplace.close', 'Close')}
          </Button>
          {entry ? (
            <Button type="button" disabled={installing} onClick={() => onInstall(entry)}>
              {installing ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Download className="size-4" />
              )}
              {t('auto.components.skills.SkillMarketplace.install', 'Install…')}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
