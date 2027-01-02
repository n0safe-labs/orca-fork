// skills.sh marketplace provider — talks to the real skills.sh endpoints the site itself uses:
//   list   GET https://www.skills.sh/api/skills/all-time/<page>   (200 per page, 1-based page)
//   search GET https://www.skills.sh/api/search?q=<q>&limit=100   (fuzzy, Algolia-backed)
// `source` is the GitHub `owner/repo`; `skillId` is the skill slug. The repository path of the
// skill is not on the wire, so it is resolved from the GitHub repo tree (cached per repo) and the
// SKILL.md / sibling files are read from raw.githubusercontent.com (no API rate limit for raw).
// skills.sh rate-limits /api/search and /api/skills to 30 requests/min per IP; the service caches
// pages for 5 minutes and the UI debounces searches.
import { summarizeSkillMarkdown } from '#shared/skills/discovery/skill-metadata'
import type {
  SkillMarketplaceEntry,
  SkillMarketplaceSort
} from '#shared/skills/marketplace/skill-marketplace'
import {
  cleanMarketplaceText,
  fetchMarketplaceBytes,
  fetchMarketplaceJson,
  fetchMarketplaceText,
  mapWithConcurrency,
  marketplaceNumber
} from './skill-marketplace-fetch'
import {
  MARKETPLACE_MAX_FILE_BYTES,
  MARKETPLACE_MAX_FILES,
  MARKETPLACE_MAX_SKILL_MD_BYTES,
  type MarketplaceFileRef,
  type MarketplaceListPage,
  type MarketplaceListParams,
  type MarketplaceProvider
} from './skill-marketplace-provider'

export const SKILLSH_ORIGIN = 'https://www.skills.sh'
const SKILLSH_JSON_MAX_BYTES = 4 * 1024 * 1024
const GITHUB_API = 'https://api.github.com'
const GITHUB_RAW = 'https://raw.githubusercontent.com'
const GITHUB_TREE_MAX_BYTES = 4 * 1024 * 1024
const TREE_CACHE_TTL_MS = 10 * 60_000
const ENTRY_CACHE_TTL_MS = 5 * 60_000
const SKILLSH_SEARCH_LIMIT = 100
// skills.sh is a Vercel function that can take ~7s on a cold cache; give it more headroom than the
// default 10s marketplace timeout.
const SKILLSH_API_TIMEOUT_MS = 25_000
const SKILLSH_RAW_TIMEOUT_MS = 10_000

type SkillsShSkill = {
  source: string
  skillId: string
  name?: string
  installs?: number
  weeklyInstalls?: number[]
  isOfficial?: boolean
}

type TreeEntry = { path?: unknown; type?: unknown; size?: unknown }

type ResolvedSkill = { repo: string; skillId: string; skillPath: string }

function parseSource(source: string): { owner: string; repo: string } | null {
  const parts = source.trim().split('/')
  if (parts.length !== 2) {
    return null
  }
  const [owner, repo] = parts
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
    return null
  }
  return { owner, repo }
}

function validSlug(value: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,63}$/.test(value)
}

function entryId(source: string, skillId: string): string {
  return `skills-sh:${source}/${skillId}`
}

function rawFileUrl(source: string, path: string): string {
  const segments = path.split('/').map((segment) => encodeURIComponent(segment))
  const [owner, repo] = source.split('/')
  return `${GITHUB_RAW}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/HEAD/${segments.join('/')}`
}

/** Splits the space-separated path words into candidates, most likely first. */
export function skillsShSkillPathCandidates(skillId: string): string[] {
  return [
    `skills/${skillId}`,
    `skills/engineering/${skillId}`,
    `skills/curated/${skillId}`,
    `skills/.curated/${skillId}`,
    `.claude/skills/${skillId}`,
    `plugins/${skillId}/skills/${skillId}`,
    `${skillId}`,
    ''
  ]
}

type RepoTree = { paths: string[]; fetchedAt: number }

const repoTrees = new Map<string, RepoTree>()
const resolvedCache = new Map<string, { value: ResolvedSkill | null; expiresAt: number }>()
const entryCache = new Map<string, { value: SkillMarketplaceEntry; expiresAt: number }>()

export function clearSkillsShCache(): void {
  repoTrees.clear()
  resolvedCache.clear()
  entryCache.clear()
}

async function loadRepoTree(fetcher: typeof fetch, source: string): Promise<string[]> {
  const cached = repoTrees.get(source)
  if (cached && Date.now() - cached.fetchedAt < TREE_CACHE_TTL_MS) {
    return cached.paths
  }
  const parsed = parseSource(source)
  if (!parsed) {
    return []
  }
  const raw = await fetchMarketplaceJson(
    fetcher,
    `${GITHUB_API}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/git/trees/HEAD?recursive=1`,
    [GITHUB_API],
    { label: 'skills.sh repo tree', maxBytes: GITHUB_TREE_MAX_BYTES }
  )
  const entries =
    raw && typeof raw === 'object' && Array.isArray((raw as { tree?: unknown }).tree)
      ? ((raw as { tree: TreeEntry[] }).tree as TreeEntry[])
      : []
  const paths = entries
    .filter((entry) => entry && entry.type === 'blob' && typeof entry.path === 'string')
    .map((entry) => entry.path as string)
  repoTrees.set(source, { paths, fetchedAt: Date.now() })
  return paths
}

function pickSkillPath(paths: readonly string[], skillId: string): string | null {
  const needle = skillId.toLowerCase()
  const matches = paths.filter((path) => /(?:^|\/)SKILL\.md$/.test(path))
  // Prefer an exact directory name match, shallowest path first so `skills/pdf` wins over nested.
  const exact = matches
    .filter((path) => {
      const dir = path.replace(/\/SKILL\.md$/, '')
      const last = dir.split('/').pop() ?? ''
      return last.toLowerCase() === needle
    })
    .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))
  if (exact.length > 0) {
    return exact[0]
  }
  const contains = matches
    .filter((path) => path.toLowerCase().includes(`/${needle}/`))
    .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))
  return contains[0] ?? null
}

/**
 * GitHub's repository page HTML lists the directories of the requested path (no API quota).
 * `github.com/<owner>/<repo>/tree/HEAD/skills` returns an embedded JSON payload with the names of
 * the directories inside `skills/`, which lets us find `skills/<category>/<skillId>/SKILL.md`
 * without the rate-limited git tree API.
 */
async function discoverSkillPathFromRepoTags(
  fetcher: typeof fetch,
  source: string,
  skillId: string
): Promise<string | null> {
  const [owner, repo] = source.split('/')
  const base = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  const needle = skillId.toLowerCase()
  const directoryNames = (html: string): string[] => {
    // GitHub embeds tree entries in a JSON script payload as `"name":"<dir>","path":"<path>","contentType":"directory"`.
    const names: string[] = []
    const pattern = /"name":"([^"]+)","path":"([^"]+)","contentType":"directory"/g
    for (const match of html.matchAll(pattern)) {
      const path = match[2]
      if (path && !path.includes('/')) {
        names.push(match[1])
      } else if (path) {
        names.push(path)
      }
    }
    return names
  }
  const getHtml = async (url: string): Promise<string | null> => {
    const response = await fetcher(url, {
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(SKILLSH_RAW_TIMEOUT_MS),
      headers: { Accept: 'text/html' }
    })
    return response.ok ? response.text() : null
  }
  try {
    const html = await getHtml(`${base}/tree/HEAD`)
    if (!html) {
      return null
    }
    const roots = directoryNames(html)
    // Candidate roots holding skills: `skills`, `skills/.curated`, `.claude/skills`, ...
    for (const prefix of ['skills', '.claude/skills', '.agents/skills', 'plugins']) {
      if (prefix.includes('/') || !roots.includes(prefix)) {
        continue
      }
      const listing = await getHtml(`${base}/tree/HEAD/${prefix}`)
      if (!listing) {
        continue
      }
      const entries = directoryNames(listing)
      const direct = entries.find((name) => name.toLowerCase() === needle)
      if (direct) {
        return `${prefix}/${direct}/SKILL.md`
      }
      // One level deeper (categories): probe the first few category directories.
      for (const category of entries.slice(0, 8)) {
        const catListing = await getHtml(`${base}/tree/HEAD/${prefix}/${category}`)
        if (!catListing) {
          continue
        }
        const hit = directoryNames(catListing).find((name) => name.toLowerCase() === needle)
        if (hit) {
          return `${prefix}/${category}/${hit}/SKILL.md`
        }
      }
    }
  } catch {
    // HTML discovery is best effort; fall through to the API/guess paths.
  }
  return null
}

/** Resolves `owner/repo` + skillId into the SKILL.md repo path, using the cached repo tree. */
async function resolveSkill(
  fetcher: typeof fetch,
  source: string,
  skillId: string
): Promise<ResolvedSkill | null> {
  const key = `${source}/${skillId}`
  const cached = resolvedCache.get(key)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value
  }
  let value: ResolvedSkill | null = null
  try {
    const paths = await loadRepoTree(fetcher, source)
    const skillPath = pickSkillPath(paths, skillId)
    if (skillPath) {
      value = { repo: source, skillId, skillPath }
    }
  } catch {
    // Tree API is rate-limited (60/h unauthenticated). Use the GitHub HTML listing and URL guesses.
  }
  if (!value) {
    const discovered = await discoverSkillPathFromRepoTags(fetcher, source, skillId)
    if (discovered) {
      value = { repo: source, skillId, skillPath: discovered }
    }
  }
  if (!value) {
    const parsed = parseSource(source)
    if (parsed) {
      for (const candidate of skillsShSkillPathCandidates(skillId)) {
        const path = candidate ? `${candidate}/SKILL.md` : 'SKILL.md'
        try {
          const response = await fetcher(rawFileUrl(source, path), {
            method: 'HEAD',
            redirect: 'error',
            credentials: 'omit',
            signal: AbortSignal.timeout(5000)
          })
          if (response.ok) {
            value = { repo: source, skillId, skillPath: path }
            break
          }
        } catch {
          // Try the next candidate layout.
        }
      }
    }
  }
  resolvedCache.set(key, { value, expiresAt: Date.now() + TREE_CACHE_TTL_MS })
  return value
}

function normalizeListSkill(raw: SkillsShSkill): {
  source: string
  skillId: string
  name: string
  installs: number | null
  official: boolean
} | null {
  const source = cleanMarketplaceText(raw.source, 200)
  const skillId = cleanMarketplaceText(raw.skillId, 128).toLowerCase()
  if (!parseSource(source) || !validSlug(skillId)) {
    return null
  }
  const name = cleanMarketplaceText(raw.name, 200) || skillId
  return {
    source,
    skillId,
    name,
    installs: marketplaceNumber(raw.installs),
    official: raw.isOfficial === true
  }
}

function buildListEntry(
  skill: {
    source: string
    skillId: string
    name: string
    installs: number | null
    official: boolean
  },
  skillPath: string,
  markdown: string
): SkillMarketplaceEntry {
  const summary = markdown ? summarizeSkillMarkdown(markdown) : { name: null, description: null }
  const declared = (summary.name ?? '').toLowerCase()
  const name = validSlug(declared) ? declared : skill.skillId
  const description =
    cleanMarketplaceText(summary.description, 4000) || `${skill.name} — skill from ${skill.source}`
  return {
    id: entryId(skill.source, skill.skillId),
    provider: 'skills-sh',
    name,
    displayName: skill.name,
    description,
    summary: description.slice(0, 280),
    owner: skill.source,
    url: `${SKILLSH_ORIGIN}/${skill.source}/${skill.skillId}`,
    stats: {
      downloads: null,
      stars: null,
      installs: skill.installs,
      versions: null
    },
    categories: skill.official ? ['official'] : [],
    topics: [],
    latestVersion: null,
    updatedAt: null,
    skillPath,
    official: skill.official || undefined
  }
}

/** Page cursor: `{"p":2}` (1-based skills.sh page) or `{"q":"pdf"}` for search (single page). */
function encodeCursor(state: { page?: number; query?: string }): string {
  return Buffer.from(JSON.stringify(state), 'utf8').toString('base64url')
}

function decodeCursor(cursor: string | null): { page?: number; query?: string } {
  if (!cursor) {
    return {}
  }
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown
    if (parsed && typeof parsed === 'object') {
      return parsed as { page?: number; query?: string }
    }
  } catch {
    // Corrupt cursors start from the first page.
  }
  return {}
}

async function fetchListSkills(
  fetcher: typeof fetch,
  page: number,
  sort: SkillMarketplaceSort
): Promise<{ skills: SkillsShSkill[]; hasMore: boolean }> {
  // skills.sh exposes `all-time` (installs) as the default leaderboard view; other sorts are
  // applied client-side on the fetched window (the public endpoints only offer time views).
  void sort
  const raw = await fetchMarketplaceJson(
    fetcher,
    `${SKILLSH_ORIGIN}/api/skills/all-time/${page}`,
    [SKILLSH_ORIGIN],
    { label: 'skills.sh list', maxBytes: SKILLSH_JSON_MAX_BYTES, timeoutMs: SKILLSH_API_TIMEOUT_MS }
  )
  const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const skills = Array.isArray(record.skills) ? (record.skills as SkillsShSkill[]) : []
  return { skills, hasMore: record.hasMore === true }
}

async function fetchSearchSkills(fetcher: typeof fetch, query: string): Promise<SkillsShSkill[]> {
  const raw = await fetchMarketplaceJson(
    fetcher,
    `${SKILLSH_ORIGIN}/api/search?q=${encodeURIComponent(query)}&limit=${SKILLSH_SEARCH_LIMIT}`,
    [SKILLSH_ORIGIN],
    {
      label: 'skills.sh search',
      maxBytes: SKILLSH_JSON_MAX_BYTES,
      timeoutMs: SKILLSH_API_TIMEOUT_MS
    }
  )
  const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return Array.isArray(record.skills) ? (record.skills as SkillsShSkill[]) : []
}

async function enrichEntries(
  fetcher: typeof fetch,
  skills: SkillsShSkill[],
  limit: number
): Promise<SkillMarketplaceEntry[]> {
  const normalized = skills
    .map((skill) => normalizeListSkill(skill))
    .filter((skill): skill is NonNullable<typeof skill> => skill !== null)
    .slice(0, limit)
  const entries = await mapWithConcurrency(normalized, 4, async (skill) => {
    const cacheKey = `${skill.source}/${skill.skillId}`
    const cached = entryCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value
    }
    const resolved = await resolveSkill(fetcher, skill.source, skill.skillId)
    const skillPath = resolved?.skillPath ?? ''
    let markdown = ''
    if (resolved) {
      markdown = await fetchMarketplaceText(
        fetcher,
        rawFileUrl(skill.source, resolved.skillPath),
        [GITHUB_RAW],
        {
          label: 'skills.sh SKILL.md',
          maxBytes: MARKETPLACE_MAX_SKILL_MD_BYTES,
          timeoutMs: SKILLSH_RAW_TIMEOUT_MS
        }
      ).catch(() => '')
    }
    const entry = buildListEntry(skill, skillPath, markdown)
    entryCache.set(cacheKey, { value: entry, expiresAt: Date.now() + ENTRY_CACHE_TTL_MS })
    return entry
  })
  return entries.filter((entry): entry is SkillMarketplaceEntry => entry !== null)
}

export const skillsShMarketplaceProvider: MarketplaceProvider = {
  id: 'skills-sh',
  origins: [SKILLSH_ORIGIN, GITHUB_API, GITHUB_RAW],

  async list(fetcher, params: MarketplaceListParams): Promise<MarketplaceListPage> {
    const limit = Math.min(Math.max(params.limit || 24, 1), 50)
    const query = params.query.trim()
    if (query.length >= 2) {
      const raw = await fetchSearchSkills(fetcher, query)
      const entries = await enrichEntries(fetcher, raw, limit)
      return { items: entries, nextCursor: null }
    }
    const state = decodeCursor(params.cursor)
    const page = Math.max(1, Math.floor(state.page ?? 1))
    const { skills, hasMore } = await fetchListSkills(fetcher, page, params.sort)
    const entries = await enrichEntries(fetcher, skills, limit)
    return {
      items: entries,
      nextCursor: hasMore ? encodeCursor({ page: page + 1 }) : null
    }
  },

  async detail(fetcher, ref) {
    const entry = entryCache.get(`${ref.owner}/${ref.name}`)?.value
    const parsed = parseSource(ref.owner)
    if (!parsed || !validSlug(ref.name.toLowerCase())) {
      throw new Error('skills-sh-skill-ref-invalid')
    }
    const resolved = await resolveSkill(fetcher, ref.owner, ref.name.toLowerCase())
    if (resolved) {
      const markdown = await fetchMarketplaceText(
        fetcher,
        rawFileUrl(ref.owner, resolved.skillPath),
        [GITHUB_RAW],
        {
          label: 'skills.sh SKILL.md',
          maxBytes: MARKETPLACE_MAX_SKILL_MD_BYTES,
          timeoutMs: SKILLSH_RAW_TIMEOUT_MS
        }
      ).catch(() => '')
      const base =
        entry ??
        buildListEntry(
          {
            source: ref.owner,
            skillId: ref.name.toLowerCase(),
            name: ref.name,
            installs: null,
            official: false
          },
          resolved.skillPath,
          markdown
        )
      return buildListEntry(
        {
          source: ref.owner,
          skillId: ref.name.toLowerCase(),
          name: base.displayName,
          installs: base.stats.installs,
          official: base.official === true
        },
        resolved.skillPath,
        markdown
      )
    }
    if (entry) {
      return entry
    }
    throw new Error('skills-sh-skill-path-unresolved')
  },

  async listFiles(fetcher, ref) {
    const skillId = ref.name.toLowerCase()
    const resolved = await resolveSkill(fetcher, ref.owner, skillId)
    if (!resolved) {
      return [{ path: 'SKILL.md', size: 0 }]
    }
    const dir = resolved.skillPath.replace(/\/SKILL\.md$/, '')
    try {
      const paths = await loadRepoTree(fetcher, ref.owner)
      const prefix = `${dir}/`
      const files: MarketplaceFileRef[] = []
      for (const path of paths) {
        if (!path.startsWith(prefix)) {
          continue
        }
        const relative = path.slice(prefix.length)
        if (!relative || relative.includes('..') || relative.startsWith('/')) {
          continue
        }
        files.push({ path: relative, size: 0 })
        if (files.length >= MARKETPLACE_MAX_FILES) {
          break
        }
      }
      if (files.length > 0) {
        return files
      }
    } catch {
      // Tree unavailable (rate limit): fall back to the single SKILL.md.
    }
    return [{ path: 'SKILL.md', size: 0 }]
  },

  async readFile(fetcher, ref, path) {
    if (!path || path.includes('..') || path.startsWith('/')) {
      throw new Error('skills-sh-skill-file-invalid')
    }
    const skillId = ref.name.toLowerCase()
    const resolved = await resolveSkill(fetcher, ref.owner, skillId)
    const dir = resolved?.skillPath.replace(/\/SKILL\.md$/, '') ?? ''
    const fullPath = dir ? `${dir}/${path}` : path
    const bytes = await fetchMarketplaceBytes(
      fetcher,
      rawFileUrl(ref.owner, fullPath),
      [GITHUB_RAW],
      {
        label: 'skills.sh file',
        maxBytes: path === 'SKILL.md' ? MARKETPLACE_MAX_SKILL_MD_BYTES : MARKETPLACE_MAX_FILE_BYTES
      }
    )
    return Buffer.from(bytes)
  }
}

/** Exposed for tests: normalizes one skills.sh list/search item. */
export function normalizeSkillsShItem(raw: SkillsShSkill) {
  return normalizeListSkill(raw)
}

/** Exposed for tests: picks the SKILL.md path for a skill id from repo paths. */
export function pickSkillsShSkillPath(paths: readonly string[], skillId: string): string | null {
  return pickSkillPath(paths, skillId)
}
