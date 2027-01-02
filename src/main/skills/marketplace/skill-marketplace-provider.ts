import type {
  SkillMarketplaceEntry,
  SkillMarketplaceProviderId,
  SkillMarketplaceSort
} from '#shared/skills/marketplace/skill-marketplace'

export type MarketplaceListParams = {
  query: string
  sort: SkillMarketplaceSort
  category: string | null
  cursor: string | null
  limit: number
}

export type MarketplaceListPage = {
  items: SkillMarketplaceEntry[]
  nextCursor: string | null
}

export type MarketplaceFileRef = {
  path: string
  size: number
}

export type MarketplaceFileBytes = {
  path: string
  bytes: Buffer
}

export type MarketplaceProvider = {
  id: SkillMarketplaceProviderId
  origins: readonly string[]
  list(fetcher: typeof fetch, params: MarketplaceListParams): Promise<MarketplaceListPage>
  detail(
    fetcher: typeof fetch,
    ref: { owner: string; name: string; skillPath: string; latestVersion?: string | null }
  ): Promise<SkillMarketplaceEntry>
  listFiles(
    fetcher: typeof fetch,
    ref: { owner: string; name: string; skillPath: string; latestVersion?: string | null }
  ): Promise<MarketplaceFileRef[]>
  readFile(
    fetcher: typeof fetch,
    ref: { owner: string; name: string; skillPath: string; latestVersion?: string | null },
    path: string
  ): Promise<Buffer>
}

export const MARKETPLACE_MAX_FILE_BYTES = 2 * 1024 * 1024
export const MARKETPLACE_MAX_SKILL_MD_BYTES = 512 * 1024
export const MARKETPLACE_MAX_TOTAL_BYTES = 16 * 1024 * 1024
export const MARKETPLACE_MAX_FILES = 128
