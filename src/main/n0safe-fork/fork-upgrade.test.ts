import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'fork-upgrade-test-'))
const statePath = join(dir, 'state.json')
const appPath = join(dir, 'Orca.app')
mkdirSync(appPath)
process.env.N0SAFE_FORK_UPGRADE_DIR = dir

vi.mock('electron', () => ({ app: { getVersion: () => '1.4.328', quit: vi.fn() } }))

const { forkUpgradeReadyVersion, forkUpgradeSnapshot, handleForkRebaseOffer } =
  await import('./fork-upgrade')

beforeEach(() => rmSync(statePath, { force: true }))
afterEach(() => rmSync(statePath, { force: true }))

describe('fork upgrade state', () => {
  it('returns null without a ready state', () => {
    expect(forkUpgradeReadyVersion()).toBeNull()
    expect(forkUpgradeSnapshot()).toEqual({ readyVersion: null })
  })

  it('returns a staged version newer than the running app', () => {
    writeFileSync(statePath, JSON.stringify({ stage: 'ready', version: '1.4.329', app: appPath }))
    expect(forkUpgradeReadyVersion()).toBe('1.4.329')
    expect(forkUpgradeSnapshot()).toEqual({ readyVersion: '1.4.329' })
  })

  it('ignores stale, non-ready or missing-app states', () => {
    writeFileSync(statePath, JSON.stringify({ stage: 'ready', version: '1.4.328', app: appPath }))
    expect(forkUpgradeReadyVersion()).toBeNull()
    writeFileSync(
      statePath,
      JSON.stringify({ stage: 'building', version: '1.4.329', app: appPath })
    )
    expect(forkUpgradeReadyVersion()).toBeNull()
    writeFileSync(
      statePath,
      JSON.stringify({ stage: 'ready', version: '1.4.329', app: join(dir, 'missing') })
    )
    expect(forkUpgradeReadyVersion()).toBeNull()
  })

  it('handles only fork rebase offers, installing when the staged build is ready', () => {
    expect(handleForkRebaseOffer({ state: 'idle' })).toBe(false)
    expect(
      handleForkRebaseOffer({
        state: 'available',
        version: '1.4.329',
        changelog: null,
        forkRebase: true
      })
    ).toBe(true)
    expect(
      handleForkRebaseOffer({
        state: 'available',
        version: '1.4.329',
        changelog: null,
        forkRebase: true,
        forkReady: true
      })
    ).toBe(true)
  })
})
