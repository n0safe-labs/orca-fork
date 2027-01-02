import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { SkillInstallResultSchema } from '../installation/skill-install-contract'

export const SKILL_MARKETPLACE_PROVIDERS = ['clawhub', 'github', 'skills-sh'] as const
export type SkillMarketplaceProviderId = (typeof SKILL_MARKETPLACE_PROVIDERS)[number]

export const SKILL_MARKETPLACE_SORTS = ['downloads', 'stars', 'installs', 'updated'] as const
export type SkillMarketplaceSort = (typeof SKILL_MARKETPLACE_SORTS)[number]

export const SKILL_MARKETPLACE_MAX_QUERY = 120
export const SKILL_MARKETPLACE_PAGE_SIZE = 24

export const SkillMarketplaceStatsSchema = lazyZodSchema(() =>
  z
    .object({
      downloads: z.number().nonnegative().nullable().default(null),
      stars: z.number().nonnegative().nullable().default(null),
      installs: z.number().nonnegative().nullable().default(null),
      versions: z.number().nonnegative().nullable().default(null)
    })
    .strict()
)

export const SkillMarketplaceEntrySchema = lazyZodSchema(() =>
  z
    .object({
      id: z.string().min(1).max(512),
      provider: z.enum(SKILL_MARKETPLACE_PROVIDERS),
      name: z.string().min(1).max(200),
      displayName: z.string().min(1).max(200),
      description: z.string().max(4000),
      summary: z.string().max(4000),
      owner: z.string().min(1).max(200),
      url: z.string().max(2048),
      stats: SkillMarketplaceStatsSchema,
      categories: z.array(z.string().max(80)).max(32),
      topics: z.array(z.string().max(80)).max(32),
      latestVersion: z.string().max(120).nullable(),
      updatedAt: z.number().nullable(),
      skillPath: z.string().max(1024),
      official: z.boolean().optional()
    })
    .strict()
)

export type SkillMarketplaceEntry = z.infer<typeof SkillMarketplaceEntrySchema>

export const SkillMarketplaceListRequestSchema = lazyZodSchema(() =>
  z
    .object({
      query: z.string().max(SKILL_MARKETPLACE_MAX_QUERY).optional(),
      provider: z.enum(['all', ...SKILL_MARKETPLACE_PROVIDERS]).optional(),
      sort: z.enum(SKILL_MARKETPLACE_SORTS).optional(),
      category: z.string().max(80).optional(),
      cursor: z.string().max(4096).nullable().optional(),
      limit: z.number().int().min(1).max(100).optional(),
      refresh: z.boolean().optional()
    })
    .strict()
)

export type SkillMarketplaceListRequest = z.infer<typeof SkillMarketplaceListRequestSchema>

export const SkillMarketplaceProviderErrorSchema = lazyZodSchema(() =>
  z
    .object({
      provider: z.enum(SKILL_MARKETPLACE_PROVIDERS),
      message: z.string().max(500)
    })
    .strict()
)

export const SkillMarketplaceListResultSchema = lazyZodSchema(() =>
  z
    .object({
      items: z.array(SkillMarketplaceEntrySchema).max(500),
      nextCursor: z.string().max(4096).nullable(),
      providers: z.array(z.enum(SKILL_MARKETPLACE_PROVIDERS)).max(8),
      errors: z.array(SkillMarketplaceProviderErrorSchema).max(8),
      fetchedAt: z.number()
    })
    .strict()
)

export type SkillMarketplaceListResult = z.infer<typeof SkillMarketplaceListResultSchema>

export const SkillMarketplaceEntryRefSchema = lazyZodSchema(() =>
  z
    .object({
      provider: z.enum(SKILL_MARKETPLACE_PROVIDERS),
      id: z.string().min(1).max(512),
      owner: z.string().min(1).max(200),
      name: z.string().min(1).max(200),
      skillPath: z.string().max(1024),
      latestVersion: z.string().max(120).nullable().optional()
    })
    .strict()
)

export type SkillMarketplaceEntryRef = z.infer<typeof SkillMarketplaceEntryRefSchema>

export const SkillMarketplaceFileListEntrySchema = lazyZodSchema(() =>
  z
    .object({
      path: z.string().max(1024),
      size: z.number().nonnegative()
    })
    .strict()
)

export const SkillMarketplaceFindingSchema = lazyZodSchema(() =>
  z
    .object({
      severity: z.enum(['info', 'warning', 'critical']),
      code: z.string().max(80),
      message: z.string().max(500),
      file: z.string().max(1024).optional(),
      line: z.number().int().positive().optional(),
      excerpt: z.string().max(300).optional()
    })
    .strict()
)

export type SkillMarketplaceFinding = z.infer<typeof SkillMarketplaceFindingSchema>

export const SkillMarketplaceVerifyResultSchema = lazyZodSchema(() =>
  z
    .object({
      entry: SkillMarketplaceEntrySchema,
      skillMd: z.string().max(200_000),
      skillMdTruncated: z.boolean(),
      frontmatter: z
        .object({
          name: z.string().max(200).nullable(),
          description: z.string().max(4000).nullable()
        })
        .strict(),
      files: z.array(SkillMarketplaceFileListEntrySchema).max(512),
      totalBytes: z.number().nonnegative(),
      findings: z.array(SkillMarketplaceFindingSchema).max(256),
      verified: z.boolean(),
      error: z.string().max(500).nullable()
    })
    .strict()
)

export type SkillMarketplaceVerifyResult = z.infer<typeof SkillMarketplaceVerifyResultSchema>

export const SkillMarketplaceInstallRequestSchema = lazyZodSchema(() =>
  z
    .object({
      ref: SkillMarketplaceEntryRefSchema,
      destination: z.union([
        z.object({ scope: z.literal('global') }).strict(),
        z
          .object({
            scope: z.literal('workspace'),
            worktreeId: z.string().min(1).optional(),
            folderWorkspaceId: z.string().min(1).optional()
          })
          .strict()
          .refine((v) => Boolean(v.worktreeId) !== Boolean(v.folderWorkspaceId))
      ]),
      providers: z.array(z.string().min(1).max(64)).max(64).optional(),
      conflictResolution: z
        .enum(['replace-unmodified', 'replace-and-discard-local', 'cancel'])
        .optional()
    })
    .strict()
)

export type SkillMarketplaceInstallRequest = z.infer<typeof SkillMarketplaceInstallRequestSchema>

export const SkillMarketplaceInstallOperationSchema = lazyZodSchema(() =>
  z.discriminatedUnion('status', [
    z.object({ status: z.literal('ok'), value: SkillInstallResultSchema }).strict(),
    z.object({ status: z.literal('failed'), message: z.string().max(500) }).strict()
  ])
)

export type SkillMarketplaceInstallOperation = z.infer<
  typeof SkillMarketplaceInstallOperationSchema
>
