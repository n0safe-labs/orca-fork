import { randomUUID } from 'node:crypto'
import { open } from 'node:fs/promises'
import { errorMessage } from '#shared/errors/error-message'
import {
  SkillMarketplaceEntryRefSchema,
  SkillMarketplaceInstallOperationSchema,
  SkillMarketplaceInstallRequestSchema,
  SkillMarketplaceListRequestSchema,
  SkillMarketplaceListResultSchema,
  SkillMarketplaceVerifyResultSchema,
  type SkillMarketplaceInstallOperation,
  type SkillMarketplaceInstallRequest
} from '#shared/skills/marketplace/skill-marketplace'
import { SKILL_UPLOAD_CHUNK_MAX_BYTES } from '#shared/skills/sharing/skill-upload-session-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { createSkillMarketplaceService } from '../../skills/marketplace/skill-marketplace-service'
import { handleMainWindowSkillIpc } from './skill-ipc-main-window'

const marketplace = createSkillMarketplaceService()

async function installFromMarketplace(
  runtime: OrcaRuntimeService,
  input: SkillMarketplaceInstallRequest
): Promise<SkillMarketplaceInstallOperation> {
  let staged: Awaited<ReturnType<typeof marketplace.stageInstallArchive>>
  try {
    staged = await marketplace.stageInstallArchive(input.ref)
  } catch (error) {
    return { status: 'failed', message: errorMessage(error).slice(0, 500) }
  }
  try {
    const identity = {
      packageId: staged.packageId,
      versionId: staged.versionId,
      packageDigest: staged.packageDigest,
      archiveSha256: staged.archiveSha256,
      compressedBytes: staged.compressedBytes
    }
    const begun = await runtime.beginSkillUpload({ package: identity })
    const chunkBytes = Math.min(
      begun.chunkBytes > 0 ? begun.chunkBytes : SKILL_UPLOAD_CHUNK_MAX_BYTES,
      SKILL_UPLOAD_CHUNK_MAX_BYTES
    )
    const handle = await open(staged.archivePath, 'r')
    try {
      let offset = 0
      while (offset < staged.compressedBytes) {
        const length = Math.min(chunkBytes, staged.compressedBytes - offset)
        const bytes = Buffer.alloc(length)
        const read = await handle.read(bytes, 0, length, offset)
        if (read.bytesRead !== length) {
          throw new Error('marketplace-transfer-source-changed')
        }
        await runtime.appendSkillUploadChunk({
          uploadId: begun.uploadId,
          offset,
          bytesBase64: bytes.toString('base64')
        })
        offset += length
      }
    } finally {
      await handle.close().catch(() => undefined)
    }
    await runtime.commitSkillUpload(begun.uploadId)
    const result = await runtime.installSharedSkillRequest({
      operationId: randomUUID(),
      package: identity,
      ingress: { kind: 'staged-upload', uploadId: begun.uploadId },
      destination: input.destination,
      ...(input.providers ? { providers: input.providers } : {}),
      ...(input.conflictResolution ? { conflictResolution: input.conflictResolution } : {})
    })
    return SkillMarketplaceInstallOperationSchema.parse({ status: 'ok', value: result })
  } catch (error) {
    return { status: 'failed', message: errorMessage(error).slice(0, 500) }
  } finally {
    await staged.cleanup()
  }
}

export function registerSkillMarketplaceIpcHandlers(runtime: OrcaRuntimeService): void {
  handleMainWindowSkillIpc('skills:marketplaceList', async (_event, value: unknown) => {
    const request = SkillMarketplaceListRequestSchema.parse(value ?? {})
    return SkillMarketplaceListResultSchema.parse(await marketplace.list(request))
  })
  handleMainWindowSkillIpc('skills:marketplaceVerify', async (_event, value: unknown) => {
    const ref = SkillMarketplaceEntryRefSchema.parse(value)
    return SkillMarketplaceVerifyResultSchema.parse(await marketplace.verifySafe(ref))
  })
  handleMainWindowSkillIpc('skills:marketplaceInstall', async (_event, value: unknown) => {
    const input = SkillMarketplaceInstallRequestSchema.parse(value)
    return SkillMarketplaceInstallOperationSchema.parse(
      await installFromMarketplace(runtime, input)
    )
  })
}
