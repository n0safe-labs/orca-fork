// Self-hosted fork identity: this build must never install or announce upstream Orca updates.
export const IS_N0SAFE_FORK = true
export const N0SAFE_FORK_REPO = 'n0safe-labs/orca-fork'
export const N0SAFE_UPSTREAM_REPO = 'stablyai/orca'
export const N0SAFE_FORK_FEED_URL = `https://github.com/${N0SAFE_FORK_REPO}/releases/latest/download`
export const N0SAFE_FORK_UPDATE_NOTE =
  'Self-hosted n0safe fork: update by rebasing the fork onto the new upstream tag (tools/orca-fork).'
