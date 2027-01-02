import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download, Loader2, RefreshCw, Search, ShieldCheck, Star } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type {
  SkillMarketplaceEntry,
  SkillMarketplaceListResult,
  SkillMarketplaceProviderId,
  SkillMarketplaceSort
} from '#shared/skills/marketplace/skill-marketplace'
import type { DiscoveredSkill } from '#shared/skills/discovery/skills'
import {
  formatMarketplaceCount,
  marketplaceProviderLabel,
  marketplaceSortLabel
} from './skill-marketplace-copy'
import { SkillMarketplaceVerifyDialog } from './SkillMarketplaceVerifyDialog'
import { SkillMarketplaceInstallDialog } from './SkillMarketplaceInstallDialog'

const SORT_OPTIONS: readonly SkillMarketplaceSort[] = ['downloads', 'stars', 'installs', 'updated']
const PROVIDER_OPTIONS: readonly ('all' | SkillMarketplaceProviderId)[] = [
  'all',
  'clawhub',
  'skills-sh',
  'github'
]
const SEARCH_DEBOUNCE_MS = 350

function installedNames(skills: readonly DiscoveredSkill[]): Set<string> {
  return new Set(skills.map((skill) => skill.name.trim().toLowerCase()))
}

export function SkillMarketplaceView({
  installedSkills
}: {
  installedSkills: readonly DiscoveredSkill[]
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [provider, setProvider] = useState<'all' | SkillMarketplaceProviderId>('all')
  const [sort, setSort] = useState<SkillMarketplaceSort>('downloads')
  const [category, setCategory] = useState<string | null>(null)
  const [result, setResult] = useState<SkillMarketplaceListResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [verifyEntry, setVerifyEntry] = useState<SkillMarketplaceEntry | null>(null)
  const [installEntry, setInstallEntry] = useState<SkillMarketplaceEntry | null>(null)
  const generationRef = useRef(0)
  const installed = useMemo(() => installedNames(installedSkills), [installedSkills])

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [query])

  const loadPage = useCallback(
    async (cursor: string | null, refresh: boolean): Promise<void> => {
      const generation = ++generationRef.current
      if (cursor) {
        setLoadingMore(true)
      } else {
        setLoading(true)
        setError(null)
      }
      try {
        const page = await window.api.skills.marketplaceList({
          query: debouncedQuery,
          provider,
          sort,
          ...(category ? { category } : {}),
          cursor,
          ...(refresh ? { refresh: true } : {})
        })
        if (generation !== generationRef.current) {
          return
        }
        setResult((current) => {
          if (!cursor || !current) {
            return page
          }
          const seen = new Set(current.items.map((item) => `${item.provider}:${item.id}`))
          return {
            ...page,
            items: [
              ...current.items,
              ...page.items.filter((item) => !seen.has(`${item.provider}:${item.id}`))
            ]
          }
        })
      } catch (cause) {
        if (generation !== generationRef.current) {
          return
        }
        setError(readIpcErrorDetail(cause) ?? String(cause))
      } finally {
        if (generation === generationRef.current) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [category, debouncedQuery, provider, sort]
  )

  useEffect(() => {
    void loadPage(null, false)
  }, [loadPage])

  const categories = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of result?.items ?? []) {
      for (const value of [...item.categories, ...item.topics]) {
        const key = value.toLowerCase()
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([value]) => value)
  }, [result])

  const refresh = (): void => {
    void loadPage(null, true)
  }

  return (
    <div className="space-y-3 pb-4">
      <div className="flex flex-wrap items-center gap-2 px-(--rail-page-gutter) pt-2">
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t(
              'auto.components.skills.SkillMarketplace.searchPlaceholder',
              'Search marketplace skills'
            )}
            aria-label={t(
              'auto.components.skills.SkillMarketplace.searchPlaceholder',
              'Search marketplace skills'
            )}
            density="compact"
            surface="background"
            inset="leadingIcon"
          />
        </div>
        <div className="flex flex-1 flex-wrap items-center gap-1.5">
          {PROVIDER_OPTIONS.map((option) => (
            <Button
              key={option}
              type="button"
              size="sm"
              variant={provider === option ? 'secondary' : 'ghost'}
              onClick={() => setProvider(option)}
            >
              {option === 'all'
                ? t('auto.components.skills.SkillMarketplace.allProviders', 'All providers')
                : marketplaceProviderLabel(option, t)}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {SORT_OPTIONS.map((option) => (
            <Button
              key={option}
              type="button"
              size="sm"
              variant={sort === option ? 'secondary' : 'ghost'}
              onClick={() => setSort(option)}
            >
              {marketplaceSortLabel(option, t)}
            </Button>
          ))}
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={t('auto.components.skills.SkillMarketplace.refresh', 'Refresh marketplace')}
          onClick={refresh}
          disabled={loading}
        >
          <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} />
        </Button>
      </div>

      {categories.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 px-(--rail-page-gutter)">
          <Button
            type="button"
            size="sm"
            variant={category === null ? 'secondary' : 'ghost'}
            onClick={() => setCategory(null)}
          >
            {t('auto.components.skills.SkillMarketplace.allCategories', 'All categories')}
          </Button>
          {categories.map((value) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={category === value ? 'secondary' : 'ghost'}
              onClick={() => setCategory(category === value ? null : value)}
            >
              {value}
            </Button>
          ))}
        </div>
      ) : null}

      {result && result.errors.length > 0 ? (
        <p className="px-(--rail-page-gutter) text-xs text-muted-foreground" role="status">
          {result.errors
            .map((item) => `${marketplaceProviderLabel(item.provider, t)}: ${item.message}`)
            .join(' · ')}
        </p>
      ) : null}
      {error ? (
        <div
          className="mx-(--rail-page-gutter) flex items-center justify-between gap-2 rounded-md border border-border p-2 text-xs text-destructive"
          role="alert"
        >
          <span className="min-w-0 wrap-anywhere">{error}</span>
          <Button type="button" size="sm" variant="outline" onClick={refresh}>
            {t('auto.components.skills.SkillMarketplace.retry', 'Retry')}
          </Button>
        </div>
      ) : null}

      {loading && !result ? (
        <div
          className="flex items-center gap-2 px-(--rail-page-gutter) py-8 text-xs text-muted-foreground"
          role="status"
        >
          <Loader2 className="size-4 animate-spin" />
          {t('auto.components.skills.SkillMarketplace.loading', 'Loading marketplace…')}
        </div>
      ) : result && result.items.length === 0 ? (
        <div className="px-(--rail-page-gutter) py-10 text-center">
          <p className="text-sm font-semibold">
            {t('auto.components.skills.SkillMarketplace.emptyTitle', 'No marketplace skills found')}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t(
              'auto.components.skills.SkillMarketplace.emptyCopy',
              'Try a different search, provider, or category.'
            )}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-border/50">
          {(result?.items ?? []).map((entry) => {
            const isInstalled = installed.has(entry.name.toLowerCase())
            return (
              <article
                key={`${entry.provider}:${entry.id}`}
                className="flex items-start gap-3 px-(--rail-page-gutter) py-2.5"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="truncate text-sm font-medium">{entry.displayName}</h3>
                    <Badge variant="compactSubtle">
                      {marketplaceProviderLabel(entry.provider, t)}
                    </Badge>
                    <span className="text-2xs text-muted-foreground">{entry.owner}</span>
                    {entry.official ? (
                      <Badge variant="compactOutline">
                        {t('auto.components.skills.SkillMarketplace.official', 'Official')}
                      </Badge>
                    ) : null}
                    {isInstalled ? (
                      <Badge variant="compactOutline">
                        {t('auto.components.skills.SkillMarketplace.installed', 'Installed')}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="line-clamp-2 text-xs text-muted-foreground">
                    {entry.summary || entry.description}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
                    {entry.stats.downloads !== null ? (
                      <span className="inline-flex items-center gap-0.5">
                        <Download className="size-3" />
                        {formatMarketplaceCount(entry.stats.downloads, intlLocale)}
                      </span>
                    ) : null}
                    {entry.stats.stars !== null ? (
                      <span className="inline-flex items-center gap-0.5">
                        <Star className="size-3" />
                        {formatMarketplaceCount(entry.stats.stars, intlLocale)}
                      </span>
                    ) : null}
                    {entry.latestVersion ? <span>v{entry.latestVersion}</span> : null}
                    {entry.categories.slice(0, 4).map((value) => (
                      <Badge key={value} variant="compactSubtle">
                        {value}
                      </Badge>
                    ))}
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setVerifyEntry(entry)}
                  >
                    <ShieldCheck className="size-3.5" />
                    {t('auto.components.skills.SkillMarketplace.verify', 'Verify')}
                  </Button>
                  <Button type="button" size="sm" onClick={() => setInstallEntry(entry)}>
                    <Download className="size-3.5" />
                    {t('auto.components.skills.SkillMarketplace.install', 'Install…')}
                  </Button>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {result?.nextCursor ? (
        <div className="flex justify-center px-(--rail-page-gutter)">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loadingMore}
            onClick={() => void loadPage(result.nextCursor, false)}
          >
            {loadingMore ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {t('auto.components.skills.SkillMarketplace.loadMore', 'Load more')}
          </Button>
        </div>
      ) : null}

      <SkillMarketplaceVerifyDialog
        entry={verifyEntry}
        installing={false}
        onClose={() => setVerifyEntry(null)}
        onInstall={(entry) => {
          setVerifyEntry(null)
          setInstallEntry(entry)
        }}
      />
      <SkillMarketplaceInstallDialog
        key={installEntry ? `${installEntry.provider}:${installEntry.id}` : 'none'}
        entry={installEntry}
        onClose={() => setInstallEntry(null)}
        onInstalled={() => undefined}
      />
    </div>
  )
}
