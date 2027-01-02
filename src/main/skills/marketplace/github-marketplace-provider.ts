import { summarizeSkillMarkdown } from '#shared/skills/discovery/skill-metadata'
import type {
  SkillMarketplaceEntry,
  SkillMarketplaceProviderId,
  SkillMarketplaceSort
} from '#shared/skills/marketplace/skill-marketplace'
import {
  cleanMarketplaceText,
  fetchMarketplaceBytes,
  fetchMarketplaceJson,
  fetchMarketplaceText,
  mapWithConcurrency,
  marketplaceNumber,
  marketplaceStringList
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

export const GITHUB_API_ORIGIN = 'https://api.github.com'
export const GITHUB_RAW_ORIGIN = 'https://raw.githubusercontent.com'
const GITHUB_TREE_MAX_BYTES = 4 * 1024 * 1024
const GITHUB_REPO_MAX_BYTES = 512 * 1024
const GITHUB_TREE_CONCURRENCY = 4
const REPO_METADATA_TTL_MS = 5 * 60_000
const GITHUB_REPOSITORY_CACHE_TTL_MS = 5 * 60_000

/** Curated public skill repositories. List order is the tie-break for equal stats. */
export const GITHUB_SKILL_REPOSITORIES = [
  { owner: 'anthropics', repo: 'skills' },
  { owner: 'openai', repo: 'skills' },
  { owner: 'obra', repo: 'superpowers' },
  { owner: 'vercel-labs', repo: 'skills' }
] as const

export type GithubRepo = { owner: string; repo: string }

type TreeEntry = { path?: unknown; type?: unknown; size?: unknown }

type RepoMetadata = {
  description: string
  stars: number | null
  updatedAt: number | null
  license: string | null
  topics: string[]
}

type SkillCandidate = {
  repo: GithubRepo
  skillPath: string
  skillDir: string
  folderName: string
}

function repoKey(repo: GithubRepo): string {
  return `${repo.owner}/${repo.repo}`
}

function entryId(repo: GithubRepo, skillPath: string): string {
  return `github:${repoKey(repo)}:${skillPath}`
}

function apiRepoUrl(repo: GithubRepo): string {
  return `${GITHUB_API_ORIGIN}/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}`
}

function rawFileUrl(repo: GithubRepo, path: string): string {
  const segments = path.split('/').map((segment) => encodeURIComponent(segment))
  return `${GITHUB_RAW_ORIGIN}/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/HEAD/${segments.join('/')}`
}

export function extractSkillPathsFromTree(tree: unknown): string[] {
  const entries =
    tree && typeof tree === 'object' && Array.isArray((tree as { tree?: unknown }).tree)
      ? ((tree as { tree: TreeEntry[] }).tree as TreeEntry[])
      : []
  const paths: string[] = []
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || entry.type !== 'blob') {
      continue
    }
    const path = typeof entry.path === 'string' ? entry.path : ''
    if (!/(?:^|\/)SKILL\.md$/.test(path)) {
      continue
    }
    // Root-hidden automation folders (e.g. .automations, .vc) are not user-facing skills;
    // repo-internal buckets like `skills/.curated/` still hold real skills.
    if (path.startsWith('.')) {
      continue
    }
    paths.push(path)
  }
  return [...new Set(paths)].sort()
}

export function skillDirFromMarkdownPath(path: string): string {
  return path.replace(/\/SKILL\.md$/i, '').replace(/^\/+|\/+$/g, '')
}

function lastPathSegment(path: string): string {
  let last = ''
  for (const segment of path.split('/')) {
    if (segment) {
      last = segment
    }
  }
  return last
}

export function parseSkillMarkdownFrontmatter(markdown: string): {
  name: string | null
  description: string | null
} {
  const summary = summarizeSkillMarkdown(markdown)
  return {
    name: summary.name ? cleanMarketplaceText(summary.name, 200) || null : null,
    description: summary.description
      ? cleanMarketplaceText(summary.description, 4000) || null
      : null
  }
}

function titleCase(value: string): string {
  return value
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

const repoMetadataCache = new Map<string, { expiresAt: number; value: RepoMetadata }>()

async function fetchRepoMetadata(fetcher: typeof fetch, repo: GithubRepo): Promise<RepoMetadata> {
  const key = repoKey(repo)
  const cached = repoMetadataCache.get(key)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value
  }
  const fallback: RepoMetadata = {
    description: '',
    stars: null,
    updatedAt: null,
    license: null,
    topics: []
  }
  try {
    const raw = await fetchMarketplaceJson(fetcher, apiRepoUrl(repo), [GITHUB_API_ORIGIN], {
      label: 'github repo',
      maxBytes: GITHUB_REPO_MAX_BYTES
    })
    const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
    const license =
      record.license && typeof record.license === 'object'
        ? cleanMarketplaceText((record.license as Record<string, unknown>).spdx_id, 60)
        : ''
    const pushedAt = cleanMarketplaceText(record.pushed_at, 40)
    const parsedDate = pushedAt ? Date.parse(pushedAt) : Number.NaN
    const value: RepoMetadata = {
      description: cleanMarketplaceText(record.description, 4000),
      stars: marketplaceNumber(record.stargazers_count),
      updatedAt: Number.isFinite(parsedDate) ? parsedDate : null,
      license: license || null,
      topics: marketplaceStringList(record.topics)
    }
    repoMetadataCache.set(key, { expiresAt: Date.now() + REPO_METADATA_TTL_MS, value })
    return value
  } catch {
    return fallback
  }
}

function buildGithubEntry(
  fetcher: typeof fetch,
  candidate: SkillCandidate,
  metadata: RepoMetadata
): Promise<SkillMarketplaceEntry> {
  return fetchMarketplaceText(
    fetcher,
    rawFileUrl(candidate.repo, candidate.skillPath),
    [GITHUB_RAW_ORIGIN],
    { label: 'github SKILL.md', maxBytes: MARKETPLACE_MAX_SKILL_MD_BYTES }
  )
    .catch(() => '')
    .then((markdown) => {
      const frontmatter = parseSkillMarkdownFrontmatter(markdown)
      const declaredName = frontmatter.name?.toLowerCase() ?? ''
      const name = /^[a-z0-9][a-z0-9-]{0,63}$/.test(declaredName)
        ? declaredName
        : candidate.folderName.toLowerCase()
      const description = frontmatter.description ?? metadata.description
      const curated = candidate.skillDir.split('/').includes('.curated')
      const repo = repoKey(candidate.repo)
      return {
        id: entryId(candidate.repo, candidate.skillPath),
        provider: 'github' as const,
        name,
        displayName: frontmatter.name ? titleCase(name) : titleCase(candidate.folderName),
        description,
        summary: description.slice(0, 280),
        owner: repo,
        url: `https://github.com/${repo}/tree/HEAD/${candidate.skillDir}`,
        stats: {
          downloads: null,
          stars: metadata.stars,
          installs: null,
          versions: null
        },
        categories: curated ? ['curated', ...metadata.topics] : metadata.topics,
        topics: metadata.topics,
        latestVersion: null,
        updatedAt: metadata.updatedAt,
        skillPath: candidate.skillPath
      }
    })
}

function sortEntries(
  entries: SkillMarketplaceEntry[],
  sort: SkillMarketplaceSort
): SkillMarketplaceEntry[] {
  const value = (entry: SkillMarketplaceEntry): number => {
    if (sort === 'stars') {
      return entry.stats.stars ?? 0
    }
    if (sort === 'updated') {
      return entry.updatedAt ?? 0
    }
    return entry.stats.downloads ?? 0
  }
  return [...entries].sort(
    (a, b) => value(b) - value(a) || a.displayName.localeCompare(b.displayName)
  )
}

type GitHubCursorState = {
  /** Offset into the unfiltered entry list; the client de-duplicates/merges across pages. */
  offset: number
}

function encodeCursor(state: GitHubCursorState): string {
  return Buffer.from(JSON.stringify(state), 'utf8').toString('base64url')
}

function decodeCursor(cursor: string | null): GitHubCursorState {
  if (!cursor) {
    return { offset: 0 }
  }
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof (parsed as GitHubCursorState).offset === 'number'
    ) {
      return { offset: Math.max(0, Math.floor((parsed as GitHubCursorState).offset)) }
    }
  } catch {
    // Corrupt cursors restart from the first page.
  }
  return { offset: 0 }
}

const repositoryEntriesCache = new Map<
  string,
  { expiresAt: number; entries: SkillMarketplaceEntry[] }
>()

export function clearGithubMarketplaceCache(): void {
  repositoryEntriesCache.clear()
  repoMetadataCache.clear()
}

async function loadRepoEntries(
  fetcher: typeof fetch,
  repo: GithubRepo
): Promise<SkillMarketplaceEntry[]> {
  const key = repoKey(repo)
  const cached = repositoryEntriesCache.get(key)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.entries
  }
  const paths = extractSkillPathsFromTree(
    await fetchMarketplaceJson(
      fetcher,
      `${apiRepoUrl(repo)}/git/trees/HEAD?recursive=1`,
      [GITHUB_API_ORIGIN],
      {
        label: 'github tree',
        maxBytes: GITHUB_TREE_MAX_BYTES
      }
    )
  )
  const metadata = await fetchRepoMetadata(fetcher, repo)
  const candidates: SkillCandidate[] = paths.map((skillPath) => {
    const skillDir = skillDirFromMarkdownPath(skillPath)
    return {
      repo,
      skillPath,
      skillDir,
      folderName: lastPathSegment(skillDir)
    }
  })
  const entries = (
    await mapWithConcurrency(candidates, GITHUB_TREE_CONCURRENCY, (candidate) =>
      buildGithubEntry(fetcher, candidate, metadata).catch(() => null)
    )
  ).filter((entry): entry is SkillMarketplaceEntry => entry !== null)
  repositoryEntriesCache.set(key, {
    expiresAt: Date.now() + GITHUB_REPOSITORY_CACHE_TTL_MS,
    entries
  })
  return entries
}

/** Parses `owner: 'owner/repo'`, `skillPath: 'dir/SKILL.md'` into safe repo coordinates. */
export function parseGithubRef(ref: {
  owner: string
  name: string
  skillPath: string
}): { repo: GithubRepo; skillPath: string } | null {
  const [repoOwner, repoName] = ref.owner.split('/')
  if (!repoOwner || !repoName || !ref.skillPath) {
    return null
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(repoOwner) || !/^[A-Za-z0-9_.-]+$/.test(repoName)) {
    return null
  }
  if (!/^[A-Za-z0-9_.\-/]+\.md$/i.test(ref.skillPath) || ref.skillPath.includes('..')) {
    return null
  }
  return { repo: { owner: repoOwner, repo: repoName }, skillPath: ref.skillPath }
}

async function listTreeFiles(
  fetcher: typeof fetch,
  parsed: { repo: GithubRepo; skillPath: string }
): Promise<MarketplaceFileRef[]> {
  const skillDir = skillDirFromMarkdownPath(parsed.skillPath)
  const raw = await fetchMarketplaceJson(
    fetcher,
    `${apiRepoUrl(parsed.repo)}/git/trees/HEAD?recursive=1`,
    [GITHUB_API_ORIGIN],
    { label: 'github tree', maxBytes: GITHUB_TREE_MAX_BYTES }
  )
  const entries =
    raw && typeof raw === 'object' && Array.isArray((raw as { tree?: unknown }).tree)
      ? ((raw as { tree: TreeEntry[] }).tree as TreeEntry[])
      : []
  const prefix = `${skillDir}/`
  const files: MarketplaceFileRef[] = []
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || entry.type !== 'blob') {
      continue
    }
    const path = typeof entry.path === 'string' ? entry.path : ''
    if (!path.startsWith(prefix)) {
      continue
    }
    const relative = path.slice(prefix.length)
    if (!relative || relative.includes('..') || relative.startsWith('/')) {
      continue
    }
    files.push({ path: relative, size: marketplaceNumber(entry.size) ?? 0 })
    if (files.length >= MARKETPLACE_MAX_FILES) {
      break
    }
  }
  return files.length > 0 ? files : [{ path: 'SKILL.md', size: 0 }]
}

export const githubMarketplaceProvider: MarketplaceProvider = {
  id: 'github' as SkillMarketplaceProviderId,
  origins: [GITHUB_API_ORIGIN, GITHUB_RAW_ORIGIN],

  async list(fetcher, params: MarketplaceListParams): Promise<MarketplaceListPage> {
    const state = decodeCursor(params.cursor)
    const limit = Math.min(Math.max(params.limit || 24, 1), 50)
    const collected: SkillMarketplaceEntry[] = []
    for (const repo of GITHUB_SKILL_REPOSITORIES) {
      collected.push(...(await loadRepoEntries(fetcher, repo).catch(() => [])))
    }
    const sorted = sortEntries(collected, params.sort)
    const items = sorted.slice(state.offset, state.offset + limit)
    const nextOffset = state.offset + items.length
    return {
      items,
      nextCursor: nextOffset < sorted.length ? encodeCursor({ offset: nextOffset }) : null
    }
  },

  async detail(fetcher, ref) {
    const parsed = parseGithubRef(ref)
    if (!parsed) {
      throw new Error('github-skill-ref-invalid')
    }
    const skillDir = skillDirFromMarkdownPath(parsed.skillPath)
    const metadata = await fetchRepoMetadata(fetcher, parsed.repo)
    return buildGithubEntry(
      fetcher,
      {
        repo: parsed.repo,
        skillPath: parsed.skillPath,
        skillDir,
        folderName: lastPathSegment(skillDir)
      },
      metadata
    )
  },

  async listFiles(fetcher, ref) {
    const parsed = parseGithubRef(ref)
    if (!parsed) {
      throw new Error('github-skill-ref-invalid')
    }
    return listTreeFiles(fetcher, parsed)
  },

  async readFile(fetcher, ref, path) {
    const parsed = parseGithubRef(ref)
    if (!parsed || !path || path.includes('..') || path.startsWith('/')) {
      throw new Error('github-skill-file-invalid')
    }
    const fullPath = `${skillDirFromMarkdownPath(parsed.skillPath)}/${path}`
    const bytes = await fetchMarketplaceBytes(
      fetcher,
      rawFileUrl(parsed.repo, fullPath),
      [GITHUB_RAW_ORIGIN],
      {
        label: 'github file',
        maxBytes: path === 'SKILL.md' ? MARKETPLACE_MAX_SKILL_MD_BYTES : MARKETPLACE_MAX_FILE_BYTES
      }
    )
    return Buffer.from(bytes)
  }
}
