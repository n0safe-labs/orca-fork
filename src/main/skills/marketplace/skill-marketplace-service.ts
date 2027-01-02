import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type {
  SkillMarketplaceEntry,
  SkillMarketplaceEntryRef,
  SkillMarketplaceListRequest,
  SkillMarketplaceListResult,
  SkillMarketplaceProviderId,
  SkillMarketplaceVerifyResult
} from '#shared/skills/marketplace/skill-marketplace'
import {
  SKILL_MARKETPLACE_PAGE_SIZE,
  SKILL_MARKETPLACE_PROVIDERS
} from '#shared/skills/marketplace/skill-marketplace'
import { createSkillPackageArchive } from '../package-archive/skill-package-creation'
import { clawHubMarketplaceProvider } from './clawhub-marketplace-provider'
import { githubMarketplaceProvider, parseGithubRef } from './github-marketplace-provider'
import { skillsShMarketplaceProvider } from './skillssh-marketplace-provider'
import { scanSkillMarketplaceContent, sortMarketplaceFindings } from './skill-marketplace-scan'
import {
  MARKETPLACE_MAX_FILE_BYTES,
  MARKETPLACE_MAX_FILES,
  MARKETPLACE_MAX_SKILL_MD_BYTES,
  MARKETPLACE_MAX_TOTAL_BYTES,
  type MarketplaceFileRef,
  type MarketplaceProvider
} from './skill-marketplace-provider'
import { mapWithConcurrency } from './skill-marketplace-fetch'

const LIST_CACHE_TTL_MS = 5 * 60_000
const LIST_CACHE_MAX_ENTRIES = 32
const DETAIL_CACHE_MAX_ENTRIES = 64
const VERIFY_MAX_LINES = 20_000
const VERIFY_MAX_CHARS = 200_000
const DOWNLOAD_CONCURRENCY = 4
const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/
const TEXT_FILE_EXTENSIONS =
  /\.(?:md|markdown|txt|json|ya?ml|toml|ini|cfg|conf|sh|bash|zsh|fish|ps1|bat|cmd|py|js|mjs|cjs|ts|tsx|jsx|rb|pl|php|go|rs|java|kt|swift|c|h|cpp|hpp|cs|sql|html?|css|scss|xml|svg|env|gitignore|dockerfile)$/i
const TEXT_FILE_NAMES = /^(?:SKILL\.md|README|LICENSE|CHANGELOG|Dockerfile|Makefile)(?:\..*)?$/i

export type SkillMarketplaceServiceOptions = {
  fetcher?: typeof fetch
  now?: () => number
}

export type StagedMarketplaceSkill = {
  entry: SkillMarketplaceEntry
  archivePath: string
  archiveSha256: string
  compressedBytes: number
  packageDigest: string
  packageId: string
  versionId: string
  name: string
  files: { path: string; size: number }[]
  stagingDirectory: string
  cleanup(): Promise<void>
}

type CacheRecord<T> = { expiresAt: number; value: T }

function cacheGet<T>(map: Map<string, CacheRecord<T>>, key: string, now: number): T | undefined {
  const hit = map.get(key)
  if (!hit) {
    return undefined
  }
  if (hit.expiresAt <= now) {
    map.delete(key)
    return undefined
  }
  return hit.value
}

function cacheSet<T>(
  map: Map<string, CacheRecord<T>>,
  key: string,
  value: T,
  now: number,
  ttlMs: number,
  maxEntries: number
): void {
  map.delete(key)
  map.set(key, { expiresAt: now + ttlMs, value })
  while (map.size > maxEntries) {
    const oldest = map.keys().next()
    if (oldest.done) {
      break
    }
    map.delete(oldest.value)
  }
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

/** Stable manifest-safe ids; version changes with the fetched content digest. */
function installIdentifiers(entry: SkillMarketplaceEntry, contentDigest: string) {
  const scope =
    entry.provider === 'github'
      ? `${entry.owner}/${entry.skillPath}`
      : `${entry.provider}:${entry.owner}/${entry.name}`
  return {
    packageId: `marketplace-${sha256Hex(`${entry.provider}:${scope}`).slice(0, 32)}`,
    versionId: `marketplace-${sha256Hex(`${entry.provider}:${contentDigest}`).slice(0, 32)}`
  }
}

function isProbablyText(path: string, bytes: Buffer): boolean {
  const base = path.split('/').pop() ?? path
  if (path === 'SKILL.md' || TEXT_FILE_EXTENSIONS.test(path) || TEXT_FILE_NAMES.test(base)) {
    return true
  }
  const probe = bytes.subarray(0, Math.min(bytes.length, 4096))
  return !probe.includes(0)
}

function trimSkillMarkdown(skillMd: string): { text: string; truncated: boolean } {
  let text = skillMd
  let truncated = false
  if (text.length > VERIFY_MAX_CHARS) {
    text = text.slice(0, VERIFY_MAX_CHARS)
    truncated = true
  }
  const lines = text.split(/\r?\n/)
  if (lines.length > VERIFY_MAX_LINES) {
    text = lines.slice(0, VERIFY_MAX_LINES).join('\n')
    truncated = true
  }
  return { text, truncated }
}

/** Reads name/description from YAML frontmatter without executing anything. */
export function parseSkillFrontmatter(markdown: string): {
  name: string | null
  description: string | null
} {
  const match = /^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/.exec(markdown.replace(/^\uFEFF/, ''))
  if (!match) {
    return { name: null, description: null }
  }
  const lines = match[1].split(/\r?\n/)
  const read = (key: string): string | null => {
    const index = lines.findIndex((line) => new RegExp(`^${key}\\s*:`).test(line))
    if (index === -1) {
      return null
    }
    let raw = lines[index].slice(lines[index].indexOf(':') + 1).trim()
    const isBlockScalar = /^[|>][+-]?\d*$/.test(raw) || /^[|>]\d*[+-]?$/.test(raw)
    if (isBlockScalar) {
      raw = ''
    } else if (/^(['"])([\s\S]*)\1$/.test(raw)) {
      raw = raw.replace(/^(['"])([\s\S]*)\1$/, '$2')
    }
    if (!raw) {
      const parts: string[] = []
      for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
        if (/^\s/.test(lines[cursor])) {
          parts.push(lines[cursor].trim())
        } else if (lines[cursor].trim() !== '') {
          break
        }
      }
      raw = parts.join(' ').trim()
    }
    return raw ? raw.slice(0, 4000) : null
  }
  return { name: read('name'), description: read('description') }
}

function selectInstallableFiles(files: readonly MarketplaceFileRef[]): MarketplaceFileRef[] {
  const seen = new Set<string>()
  const out: MarketplaceFileRef[] = []
  for (const file of files) {
    const path = file.path.replace(/^\.\//, '').trim()
    if (
      !path ||
      path.startsWith('/') ||
      path.includes('\\') ||
      path.includes('\0') ||
      path.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')
    ) {
      continue
    }
    if (/(?:^|\/)(?:node_modules|\.git)\//.test(path)) {
      continue
    }
    if (seen.has(path)) {
      continue
    }
    seen.add(path)
    out.push({ path, size: file.size })
    if (out.length >= MARKETPLACE_MAX_FILES) {
      break
    }
  }
  return out
}

function fallbackEntry(ref: SkillMarketplaceEntryRef): SkillMarketplaceEntry {
  return {
    id: ref.id,
    provider: ref.provider,
    name: ref.name,
    displayName: ref.name,
    description: '',
    summary: '',
    owner: ref.owner,
    url: '',
    stats: { downloads: null, stars: null, installs: null, versions: null },
    categories: [],
    topics: [],
    latestVersion: ref.latestVersion ?? null,
    updatedAt: null,
    skillPath: ref.skillPath
  }
}

function decodeCombinedCursor(cursor: string | null): Record<string, string> {
  if (!cursor) {
    return {}
  }
  try {
    const parsed = JSON.parse(cursor) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.fromEntries(
        Object.entries(parsed as Record<string, unknown>).filter(
          (pair): pair is [string, string] => typeof pair[1] === 'string'
        )
      )
    }
  } catch {
    // Single-provider opaque cursor, forwarded as-is by the caller.
  }
  return {}
}

function mergeWindow(
  items: SkillMarketplaceEntry[],
  sort: NonNullable<SkillMarketplaceListRequest['sort']>,
  limit: number
): SkillMarketplaceEntry[] {
  const value = (entry: SkillMarketplaceEntry): number => {
    if (sort === 'stars') {
      return entry.stats.stars ?? 0
    }
    if (sort === 'updated') {
      return entry.updatedAt ?? 0
    }
    if (sort === 'installs') {
      return entry.stats.installs ?? 0
    }
    return entry.stats.downloads ?? 0
  }
  const unique = new Map<string, SkillMarketplaceEntry>()
  for (const item of items) {
    unique.set(`${item.provider}:${item.id}`, item)
  }
  return [...unique.values()]
    .sort((a, b) => value(b) - value(a) || a.displayName.localeCompare(b.displayName))
    .slice(0, limit)
}

export class SkillMarketplaceService {
  private readonly providers: Record<SkillMarketplaceProviderId, MarketplaceProvider> = {
    clawhub: clawHubMarketplaceProvider,
    github: githubMarketplaceProvider,
    'skills-sh': skillsShMarketplaceProvider
  }
  private readonly fetcher: typeof fetch
  private readonly now: () => number
  private readonly listCache = new Map<string, CacheRecord<SkillMarketplaceListResult>>()
  private readonly entryCache = new Map<string, CacheRecord<SkillMarketplaceEntry>>()
  private readonly detailCache = new Map<string, CacheRecord<SkillMarketplaceEntry>>()

  constructor(options: SkillMarketplaceServiceOptions = {}) {
    this.fetcher = options.fetcher ?? fetch
    this.now = options.now ?? Date.now
  }

  async list(request: SkillMarketplaceListRequest): Promise<SkillMarketplaceListResult> {
    const query = (request.query ?? '').trim().slice(0, 120)
    const providerFilter = request.provider ?? 'all'
    const sort = request.sort ?? 'downloads'
    const category = request.category?.trim() || null
    const cursor = request.cursor ?? null
    const limit = request.limit ?? SKILL_MARKETPLACE_PAGE_SIZE
    const now = this.now()
    const cacheKey = JSON.stringify([query, providerFilter, sort, category, cursor, limit])
    if (!request.refresh) {
      const cached = cacheGet(this.listCache, cacheKey, now)
      if (cached) {
        return cached
      }
    }
    const providers: SkillMarketplaceProviderId[] =
      providerFilter === 'all' ? [...SKILL_MARKETPLACE_PROVIDERS] : [providerFilter]
    const combinedCursors = providerFilter === 'all' ? decodeCombinedCursor(cursor) : {}
    const errors: SkillMarketplaceListResult['errors'] = []
    const pages = await Promise.all(
      providers.map(async (providerId) => {
        try {
          const page = await this.providers[providerId].list(this.fetcher, {
            query,
            sort,
            category,
            cursor: providerFilter === 'all' ? (combinedCursors[providerId] ?? null) : cursor,
            limit
          })
          for (const item of page.items) {
            cacheSet(
              this.entryCache,
              `${item.provider}:${item.id}`,
              item,
              this.now(),
              LIST_CACHE_TTL_MS,
              DETAIL_CACHE_MAX_ENTRIES
            )
          }
          return { providerId, page }
        } catch (error) {
          errors.push({
            provider: providerId,
            message: error instanceof Error ? error.message.slice(0, 300) : 'provider unavailable'
          })
          return { providerId, page: { items: [] as SkillMarketplaceEntry[], nextCursor: null } }
        }
      })
    )
    const byProviderCursors: Record<string, string> = {}
    for (const { providerId, page } of pages) {
      if (page.nextCursor) {
        byProviderCursors[providerId] = page.nextCursor
      }
    }
    const allItems = pages.flatMap(({ page }) => page.items)
    const result: SkillMarketplaceListResult = {
      items:
        providerFilter === 'all' ? mergeWindow(allItems, sort, limit) : allItems.slice(0, limit),
      nextCursor:
        Object.keys(byProviderCursors).length > 0
          ? providerFilter === 'all'
            ? JSON.stringify(byProviderCursors)
            : (Object.values(byProviderCursors)[0] ?? null)
          : null,
      providers,
      errors,
      fetchedAt: this.now()
    }
    cacheSet(this.listCache, cacheKey, result, now, LIST_CACHE_TTL_MS, LIST_CACHE_MAX_ENTRIES)
    return result
  }

  async verify(ref: SkillMarketplaceEntryRef): Promise<SkillMarketplaceVerifyResult> {
    const provider = this.providers[ref.provider]
    if (!provider) {
      throw new Error('marketplace-provider-unknown')
    }
    const entry = await this.resolveEntry(provider, ref)
    const files = await provider
      .listFiles(this.fetcher, ref)
      .catch(() => [{ path: 'SKILL.md', size: 0 }])
    const skillMdBytes = await provider.readFile(this.fetcher, ref, 'SKILL.md')
    const trimmed = trimSkillMarkdown(skillMdBytes.toString('utf8'))
    const frontmatter = parseSkillFrontmatter(trimmed.text)
    const findings = sortMarketplaceFindings(
      scanSkillMarketplaceContent({ skillMd: trimmed.text, files })
    )
    const withinBounds =
      skillMdBytes.byteLength <= MARKETPLACE_MAX_SKILL_MD_BYTES &&
      files.length <= MARKETPLACE_MAX_FILES
    return {
      entry,
      skillMd: trimmed.text,
      skillMdTruncated: trimmed.truncated,
      frontmatter,
      files: files.slice(0, MARKETPLACE_MAX_FILES),
      totalBytes: files.reduce((total, file) => total + file.size, 0),
      findings,
      verified: withinBounds && Boolean(frontmatter.name || frontmatter.description),
      error: null
    }
  }

  /** Never throws: a missing upstream skill turns into a report with `error` set. */
  async verifySafe(ref: SkillMarketplaceEntryRef): Promise<SkillMarketplaceVerifyResult> {
    try {
      return await this.verify(ref)
    } catch (error) {
      const entry = await this.resolveEntry(this.providers[ref.provider], ref).catch(() =>
        fallbackEntry(ref)
      )
      return {
        entry,
        skillMd: '',
        skillMdTruncated: false,
        frontmatter: { name: null, description: null },
        files: [],
        totalBytes: 0,
        findings: [],
        verified: false,
        error: error instanceof Error ? error.message.slice(0, 300) : 'verify-failed'
      }
    }
  }

  /**
   * Downloads the SKILL.md + text siblings into a staging directory and builds the canonical skill
   * package archive. The caller owns the staging directory and must call cleanup().
   */
  async stageInstallArchive(ref: SkillMarketplaceEntryRef): Promise<StagedMarketplaceSkill> {
    const provider = this.providers[ref.provider]
    if (!provider) {
      throw new Error('marketplace-provider-unknown')
    }
    const entry = await this.resolveEntry(provider, ref)
    const fileList = await provider.listFiles(this.fetcher, ref)
    const selected = selectInstallableFiles(fileList)
    if (!selected.some((file) => file.path === 'SKILL.md')) {
      throw new Error('marketplace-skill-markdown-missing')
    }
    const stagingDirectory = await mkdtemp(join(tmpdir(), 'orca-marketplace-skill-'))
    try {
      const skillDirectory = join(stagingDirectory, 'skill')
      const archivePath = join(stagingDirectory, 'skill-package.tar.gz')
      const downloaded = await mapWithConcurrency(selected, DOWNLOAD_CONCURRENCY, (file) =>
        provider.readFile(this.fetcher, ref, file.path)
      )
      let totalBytes = 0
      for (const [index, bytes] of downloaded.entries()) {
        const file = selected[index]
        if (bytes.byteLength > MARKETPLACE_MAX_FILE_BYTES) {
          throw new Error('marketplace-file-size-limit')
        }
        totalBytes += bytes.byteLength
        if (totalBytes > MARKETPLACE_MAX_TOTAL_BYTES) {
          throw new Error('marketplace-total-size-limit')
        }
        if (!isProbablyText(file.path, bytes)) {
          continue
        }
        const target = join(skillDirectory, ...file.path.split('/'))
        await mkdir(dirname(target), { recursive: true, mode: 0o700 })
        await writeFile(target, bytes, { mode: 0o600 })
      }
      const skillMd =
        downloaded[selected.findIndex((file) => file.path === 'SKILL.md')].toString('utf8')
      const frontmatter = parseSkillFrontmatter(skillMd)
      const declaredName = frontmatter.name?.toLowerCase() ?? ''
      const name = NAME_PATTERN.test(declaredName) ? declaredName : entry.name.toLowerCase()
      if (!NAME_PATTERN.test(name)) {
        throw new Error('marketplace-skill-name-invalid')
      }
      const provisionalIds = installIdentifiers(entry, sha256Hex(skillMd))
      const identity = await createSkillPackageArchive({
        sourceDirectory: skillDirectory,
        archivePath,
        packageId: provisionalIds.packageId,
        versionId: provisionalIds.versionId
      })
      const digest = identity.manifest.packageDigest
      // The manifest baked into the archive carries these exact ids; return them so the
      // installer's expectedPackageId/expectedVersionId match (no skill-package-identity-mismatch).
      return {
        entry,
        archivePath,
        archiveSha256: identity.archiveSha256,
        compressedBytes: identity.compressedBytes,
        packageDigest: digest,
        packageId: identity.manifest.packageId,
        versionId: identity.manifest.versionId,
        name: identity.manifest.name,
        files: identity.manifest.files.map((file) => ({ path: file.path, size: file.size })),
        stagingDirectory,
        cleanup: async () => {
          await rm(stagingDirectory, { recursive: true, force: true }).catch(() => undefined)
        }
      }
    } catch (error) {
      await rm(stagingDirectory, { recursive: true, force: true }).catch(() => undefined)
      throw error
    }
  }

  private async resolveEntry(
    provider: MarketplaceProvider,
    ref: SkillMarketplaceEntryRef
  ): Promise<SkillMarketplaceEntry> {
    const key = `${ref.provider}:${ref.owner}:${ref.name}:${ref.skillPath}:${ref.latestVersion ?? ''}`
    const now = this.now()
    const cached = cacheGet(this.detailCache, key, now)
    if (cached) {
      return cached
    }
    if (ref.provider === 'github' && !parseGithubRef(ref)) {
      throw new Error('marketplace-ref-invalid')
    }
    if (ref.provider === 'clawhub' && !/^[A-Za-z0-9_.-]{1,120}$/.test(ref.owner)) {
      throw new Error('marketplace-ref-invalid')
    }
    if (ref.provider === 'skills-sh' && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(ref.owner)) {
      throw new Error('marketplace-ref-invalid')
    }
    try {
      const detail = await provider.detail(this.fetcher, ref)
      cacheSet(this.detailCache, key, detail, now, LIST_CACHE_TTL_MS, DETAIL_CACHE_MAX_ENTRIES)
      return detail
    } catch (error) {
      const listHit = cacheGet(this.entryCache, `${ref.provider}:${ref.id}`, now)
      if (listHit) {
        return listHit
      }
      throw error
    }
  }
}

export function createSkillMarketplaceService(
  options: SkillMarketplaceServiceOptions = {}
): SkillMarketplaceService {
  return new SkillMarketplaceService(options)
}
