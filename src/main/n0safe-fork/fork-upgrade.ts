// Fork upgrade: the GitHub Actions-style worker runs locally (launchd), rebases the fork patch
// onto the new upstream tag, verifies, builds and stages the app under a state directory.
// The running app only watches that state: it offers the staged app, installs it on Restart,
// or installs+relaunches by itself in automatic mode when no agent is working.
import { app } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { compareAppVersions } from '../../shared/app-lifecycle/identity/app-version'
import type { UpdateStatus } from '../../shared/updater/update-status-types'

import { IS_N0SAFE_FORK } from './fork-identity'

export const N0SAFE_FORK_UPGRADE_DIR =
  process.env.N0SAFE_FORK_UPGRADE_DIR || join(homedir(), '.local', 'state', 'n0safe-orca-upgrade')
export const N0SAFE_FORK_UPGRADE_STATE = join(N0SAFE_FORK_UPGRADE_DIR, 'state.json')
export const N0SAFE_FORK_UPGRADE_AGENT = 'com.mathis.orca-fork-upgrade'
const TRIGGER_STAMP = join(N0SAFE_FORK_UPGRADE_DIR, 'last-trigger')
const TRIGGER_INTERVAL_MS = 60 * 60 * 1000
const INSTALLER = join(homedir(), '.local', 'bin', 'orca-fork-install-staged')

type ForkUpgradeState = { stage?: string; version?: string; app?: string }

export function readForkUpgradeState(): ForkUpgradeState | null {
  try {
    return JSON.parse(readFileSync(N0SAFE_FORK_UPGRADE_STATE, 'utf8')) as ForkUpgradeState
  } catch {
    return null
  }
}

/** Version of a staged fork build newer than this app, or null when nothing is ready. */
export function forkUpgradeReadyVersion(): string | null {
  const state = readForkUpgradeState()
  if (state?.stage !== 'ready' || !state.version || !state.app) {
    return null
  }
  if (!existsSync(state.app)) {
    return null
  }
  return compareAppVersions(state.version, app.getVersion()) > 0 ? state.version : null
}

/** What the renderer store sees: plain data, no functions. */
export function forkUpgradeSnapshot(): { readyVersion: string | null } | null {
  return IS_N0SAFE_FORK ? { readyVersion: forkUpgradeReadyVersion() } : null
}

/** Ask the local launchd worker to rebase/verify/build now; throttled, no-op without the agent. */
export function triggerForkUpgradeWorker(): void {
  try {
    if (existsSync(TRIGGER_STAMP)) {
      const last = Number(readFileSync(TRIGGER_STAMP, 'utf8'))
      if (Number.isFinite(last) && Date.now() - last < TRIGGER_INTERVAL_MS) {
        return
      }
    }
    writeFileSync(TRIGGER_STAMP, String(Date.now()))
  } catch {
    // A missing state directory just means the worker has never been installed.
  }
  try {
    const uid = typeof process.getuid === 'function' ? process.getuid() : 501
    const child = spawn(
      '/bin/launchctl',
      ['kickstart', `gui/${uid}/${N0SAFE_FORK_UPGRADE_AGENT}`],
      {
        detached: true,
        stdio: 'ignore'
      }
    )
    child.on('error', () => {})
    child.unref()
  } catch {
    // Triggering is best effort; the periodic worker still picks the release up.
  }
}

let installing = false

/** Spawn the staged installer (waits for this pid to exit, swaps the app, reopens it) and quit. */
export function startForkUpgradeInstall(): boolean {
  if (installing) {
    return false
  }
  if (!forkUpgradeReadyVersion() || !existsSync(INSTALLER)) {
    return false
  }
  installing = true
  try {
    const child = spawn(INSTALLER, ['--wait-pid', String(process.pid), '--relaunch'], {
      detached: true,
      stdio: 'ignore'
    })
    child.on('error', () => {
      installing = false
    })
    child.unref()
    // If a renderer vetoes quit (unsaved work, upload prompt) the quit is aborted: log it once so
    // the settings check is diagnosable instead of silently stuck.
    const timer = setTimeout(() => {
      if (installing) {
        console.warn('[fork-upgrade] quit not completed within 20s; installer will keep waiting')
      }
    }, 20_000)
    timer.unref?.()
    app.quit()
    return true
  } catch {
    installing = false
    return false
  }
}

/** Called by main when a quit attempt aborted: cancel the pending install so it can be retried. */
export function forkUpgradeQuitAborted(): void {
  installing = false
}

/** True for a fork rebase offer: never download it; install the staged fork build when ready. */
export function handleForkRebaseOffer(status: UpdateStatus): boolean {
  if (status.state !== 'available' || !status.forkRebase) {
    return false
  }
  if (status.forkReady) {
    startForkUpgradeInstall()
  }
  return true
}

/** Polls the worker state file; calls `onReady` with the staged version while it stays newer. */
export function watchForkUpgrade(onReady: (version: string) => void): void {
  const tick = (): void => {
    if (installing) {
      return
    }
    const version = forkUpgradeReadyVersion()
    if (version) {
      onReady(version)
    }
  }
  tick()
  setInterval(tick, 10_000).unref?.()
}
