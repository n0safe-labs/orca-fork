import type {
  SkillMarketplaceEntry,
  SkillMarketplaceSort
} from '#shared/skills/marketplace/skill-marketplace'
import {
  cleanMarketplaceText,
  fetchMarketplaceBytes,
  fetchMarketplaceJson,
  fetchMarketplaceText,
  marketplaceNumber,
  marketplaceStringList
} from './skill-marketplace-fetch'
import {
  MARKETPLACE_MAX_FILE_BYTES,
  MARKETPLACE_MAX_SKILL_MD_BYTES,
  type MarketplaceFileRef,
  type MarketplaceListPage,
  type MarketplaceListParams,
  type MarketplaceProvider
} from './skill-marketplace-provider'

export const CLAWHUB_ORIGIN = 'https://clawhub.ai'
const CLAWHUB_JSON_MAX_BYTES = 2 * 1024 * 1024
const CLAWHUB_PAGE_LIMIT = 24

type Ref = { owner: string; name: string; skillPath: string; latestVersion?: string | null }

function skillUrl(owner: string, slug: string): string {
  return `${CLAWHUB_ORIGIN}/${encodeURIComponent(owner)}/skills/${encodeURIComponent(slug)}`
}

function entryId(owner: string, slug: string): string {
  return `clawhub:${owner}/${slug}`
}

function clawhubSort(sort: SkillMarketplaceSort): string {
  return sort === 'updated' ? 'updated' : sort
}

function normalizeStats(value: unknown): SkillMarketplaceEntry['stats'] {
  const stats = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  return {
    downloads: marketplaceNumber(stats.downloads),
    stars: marketplaceNumber(stats.stars),
    installs: marketplaceNumber(stats.installs),
    versions: marketplaceNumber(stats.versions)
  }
}

function normalizeTagList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return marketplaceStringList(value)
  }
  if (value && typeof value === 'object') {
    return marketplaceStringList(Object.keys(value as Record<string, unknown>))
  }
  return []
}

/** Normalizes one item from `GET /api/v1/skills` or a search result into the shared entry shape. */
export function normalizeClawHubListEntry(raw: unknown): SkillMarketplaceEntry | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const item = raw as Record<string, unknown>
  const native =
    item.native && typeof item.native === 'object' ? (item.native as Record<string, unknown>) : null
  const nativeSkill =
    native?.skill && typeof native.skill === 'object'
      ? (native.skill as Record<string, unknown>)
      : null
  const ownerHandle =
    cleanMarketplaceText(item.ownerHandle, 120) ||
    cleanMarketplaceText(native?.ownerHandle, 120) ||
    cleanMarketplaceText((nativeSkill as { ownerHandle?: unknown } | null)?.ownerHandle, 120)
  const slug = cleanMarketplaceText(item.slug, 120)
  if (!ownerHandle || !slug) {
    return null
  }
  const displayName = cleanMarketplaceText(item.displayName, 200) || slug
  const summary =
    cleanMarketplaceText(item.summary, 4000) ||
    cleanMarketplaceText(nativeSkill?.summary, 4000) ||
    cleanMarketplaceText(item.description, 4000)
  const stats = normalizeStats(item.stats ?? nativeSkill?.stats)
  const latestVersion = cleanMarketplaceText(
    item.latestVersion && typeof item.latestVersion === 'object'
      ? (item.latestVersion as Record<string, unknown>).version
      : undefined,
    120
  )
  const updatedAt =
    marketplaceNumber(item.updatedAt) ??
    marketplaceNumber(
      item.metrics && typeof item.metrics === 'object'
        ? (item.metrics as Record<string, unknown>).updatedAt
        : undefined
    ) ??
    marketplaceNumber(nativeSkill?.updatedAt)
  const categories = marketplaceStringList(item.categories ?? nativeSkill?.categories)
  const topics = marketplaceStringList(item.topics ?? nativeSkill?.topics)
  const official =
    typeof item.official === 'boolean'
      ? item.official
      : native && native.official === true
        ? true
        : undefined
  return {
    id: entryId(ownerHandle, slug),
    provider: 'clawhub',
    name: slug,
    displayName,
    description: summary,
    summary,
    owner: ownerHandle,
    url: skillUrl(ownerHandle, slug),
    stats,
    categories,
    topics: [...new Set([...topics, ...normalizeTagList(item.tags ?? nativeSkill?.tags)])].slice(
      0,
      32
    ),
    latestVersion: latestVersion || null,
    updatedAt,
    skillPath: '',
    ...(official ? { official: true } : {})
  }
}

/** Normalizes `GET /api/v1/skills/<slug>?owner=` (`{ skill, latestVersion, owner }`). */
export function normalizeClawHubDetail(
  raw: unknown,
  ref: { owner: string; name: string }
): SkillMarketplaceEntry | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const payload = raw as Record<string, unknown>
  const skill =
    payload.skill && typeof payload.skill === 'object'
      ? (payload.skill as Record<string, unknown>)
      : {}
  const owner =
    payload.owner && typeof payload.owner === 'object'
      ? (payload.owner as Record<string, unknown>)
      : {}
  const ownerHandle = cleanMarketplaceText(owner.handle, 120) || ref.owner
  const slug = cleanMarketplaceText(skill.slug, 120) || ref.name
  if (!ownerHandle || !slug) {
    return null
  }
  const displayName = cleanMarketplaceText(skill.displayName, 200) || slug
  const summary = cleanMarketplaceText(skill.summary, 4000)
  const latestVersion =
    payload.latestVersion && typeof payload.latestVersion === 'object'
      ? (payload.latestVersion as Record<string, unknown>)
      : null
  return {
    id: entryId(ownerHandle, slug),
    provider: 'clawhub',
    name: slug,
    displayName,
    description: summary,
    summary,
    owner: ownerHandle,
    url: skillUrl(ownerHandle, slug),
    stats: normalizeStats(skill.stats),
    categories: marketplaceStringList(skill.categories),
    topics: [
      ...new Set([...marketplaceStringList(skill.topics), ...normalizeTagList(skill.tags)])
    ].slice(0, 32),
    latestVersion: cleanMarketplaceText(latestVersion?.version, 120) || null,
    updatedAt: marketplaceNumber(skill.updatedAt) ?? marketplaceNumber(skill.createdAt),
    skillPath: ''
  }
}

async function fetchSkillDetailRaw(
  fetcher: typeof fetch,
  ref: Ref
): Promise<Record<string, unknown> | null> {
  const url = `${CLAWHUB_ORIGIN}/api/v1/skills/${encodeURIComponent(ref.name)}?owner=${encodeURIComponent(ref.owner)}`
  const raw = await fetchMarketplaceJson(fetcher, url, [CLAWHUB_ORIGIN], {
    label: 'clawhub detail',
    maxBytes: CLAWHUB_JSON_MAX_BYTES
  })
  return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
}

async function resolveVersion(fetcher: typeof fetch, ref: Ref): Promise<string | null> {
  if (ref.latestVersion) {
    return ref.latestVersion
  }
  const detail = await fetchSkillDetailRaw(fetcher, ref)
  const latest = detail?.latestVersion
  const version =
    latest && typeof latest === 'object' ? (latest as Record<string, unknown>).version : undefined
  return cleanMarketplaceText(version, 120) || null
}

async function listVersionFiles(fetcher: typeof fetch, ref: Ref): Promise<MarketplaceFileRef[]> {
  const version = await resolveVersion(fetcher, ref)
  if (!version) {
    return [{ path: 'SKILL.md', size: 0 }]
  }
  const url = `${CLAWHUB_ORIGIN}/api/v1/skills/${encodeURIComponent(ref.name)}/versions/${encodeURIComponent(version)}?owner=${encodeURIComponent(ref.owner)}`
  const raw = await fetchMarketplaceJson(fetcher, url, [CLAWHUB_ORIGIN], {
    label: 'clawhub version',
    maxBytes: CLAWHUB_JSON_MAX_BYTES
  })
  const versionPayload =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>).version : null
  const files =
    versionPayload && typeof versionPayload === 'object'
      ? (versionPayload as Record<string, unknown>).files
      : null
  if (!Array.isArray(files)) {
    return [{ path: 'SKILL.md', size: 0 }]
  }
  const out: MarketplaceFileRef[] = []
  for (const file of files) {
    if (!file || typeof file !== 'object') {
      continue
    }
    const record = file as Record<string, unknown>
    const path = cleanMarketplaceText(record.path, 1024)
    if (!path) {
      continue
    }
    out.push({ path, size: marketplaceNumber(record.size) ?? 0 })
  }
  return out.length > 0 ? out : [{ path: 'SKILL.md', size: 0 }]
}

export const clawHubMarketplaceProvider: MarketplaceProvider = {
  id: 'clawhub',
  origins: [CLAWHUB_ORIGIN],

  async list(fetcher, params: MarketplaceListParams): Promise<MarketplaceListPage> {
    const limit = Math.min(Math.max(params.limit || CLAWHUB_PAGE_LIMIT, 1), 50)
    if (params.query.trim()) {
      const url = `${CLAWHUB_ORIGIN}/api/v1/search?q=${encodeURIComponent(params.query.trim())}&limit=${limit}`
      const raw = await fetchMarketplaceJson(fetcher, url, [CLAWHUB_ORIGIN], {
        label: 'clawhub search',
        maxBytes: CLAWHUB_JSON_MAX_BYTES
      })
      const results =
        raw && typeof raw === 'object' && Array.isArray((raw as { results?: unknown }).results)
          ? ((raw as { results: unknown[] }).results as unknown[])
          : []
      const items = results
        .map(normalizeClawHubListEntry)
        .filter((entry): entry is SkillMarketplaceEntry => entry !== null)
      return { items: filterByCategory(items, params.category), nextCursor: null }
    }
    const query = new URLSearchParams({
      limit: String(limit),
      sort: clawhubSort(params.sort)
    })
    if (params.cursor) {
      query.set('cursor', params.cursor)
    }
    const url = `${CLAWHUB_ORIGIN}/api/v1/skills?${query.toString()}`
    const raw = await fetchMarketplaceJson(fetcher, url, [CLAWHUB_ORIGIN], {
      label: 'clawhub list',
      maxBytes: CLAWHUB_JSON_MAX_BYTES
    })
    const payload = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
    const rawItems = Array.isArray(payload.items) ? payload.items : []
    const items = rawItems
      .map(normalizeClawHubListEntry)
      .filter((entry): entry is SkillMarketplaceEntry => entry !== null)
    return {
      items: filterByCategory(items, params.category),
      nextCursor: cleanMarketplaceText(payload.nextCursor, 4096) || null
    }
  },

  async detail(fetcher, ref) {
    const raw = await fetchSkillDetailRaw(fetcher, ref)
    const entry = normalizeClawHubDetail(raw, ref)
    if (!entry) {
      throw new Error('clawhub skill not found')
    }
    return entry
  },

  async listFiles(fetcher, ref) {
    return listVersionFiles(fetcher, ref)
  },

  async readFile(fetcher, ref, path) {
    const version = await resolveVersion(fetcher, ref)
    const query = new URLSearchParams({ owner: ref.owner, path })
    if (version) {
      query.set('version', version)
    }
    const url = `${CLAWHUB_ORIGIN}/api/v1/skills/${encodeURIComponent(ref.name)}/file?${query.toString()}`
    const bytes = await fetchMarketplaceBytes(fetcher, url, [CLAWHUB_ORIGIN], {
      label: 'clawhub file',
      maxBytes: path === 'SKILL.md' ? MARKETPLACE_MAX_SKILL_MD_BYTES : MARKETPLACE_MAX_FILE_BYTES
    })
    return Buffer.from(bytes)
  }
}

function filterByCategory(
  items: SkillMarketplaceEntry[],
  category: string | null
): SkillMarketplaceEntry[] {
  if (!category) {
    return items
  }
  const wanted = category.toLowerCase()
  return items.filter(
    (item) =>
      item.categories.some((value) => value.toLowerCase() === wanted) ||
      item.topics.some((value) => value.toLowerCase() === wanted)
  )
}

/** Exposed for tests: raw SKILL.md text is fetched with the same bounded helper. */
export async function fetchClawHubSkillMarkdown(
  fetcher: typeof fetch,
  owner: string,
  slug: string
): Promise<string> {
  const url = `${CLAWHUB_ORIGIN}/api/v1/skills/${encodeURIComponent(slug)}/file?owner=${encodeURIComponent(owner)}&path=SKILL.md`
  return fetchMarketplaceText(fetcher, url, [CLAWHUB_ORIGIN], {
    label: 'clawhub SKILL.md',
    maxBytes: MARKETPLACE_MAX_SKILL_MD_BYTES
  })
}
