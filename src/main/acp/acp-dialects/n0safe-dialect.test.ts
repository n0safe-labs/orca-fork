import { expect, it } from 'vitest'
import { MAX_AGENT_SESSION_PROVIDER_LIMITS } from '../../../shared/agent-session/conversation-context/agent-session-provider-limits'
import { N0SAFE_ACP_DIALECT } from './n0safe-dialect'

function providerLimits(meta: unknown) {
  const read = N0SAFE_ACP_DIALECT.providerLimits
  if (!read) {
    throw new Error('n0safe dialect reports no provider limits')
  }
  return read(meta)
}

const SONNET_DAILY = {
  id: 'sonnet-daily',
  label: 'Claude Sonnet daily',
  scope: { scope: 'model', model: 'anthropic/claude-sonnet-4.5' },
  unit: 'requests',
  used: 7,
  limit: 50,
  remaining: 43,
  resets_at: 1798761600,
  window: 'day',
  source: 'config'
}

const report = (limits: unknown[], overrides: Record<string, unknown> = {}) => ({
  provider: '9router',
  fetched_at: 1767000000,
  limits,
  notes: ['pool ocg: 2/6 ready'],
  ...overrides
})

it('reads the model scope, unit and reset seconds from a standard usage_update', () => {
  expect(providerLimits({ 'n0safe/usage': [report([SONNET_DAILY])] })).toEqual([
    {
      provider: '9router',
      fetchedAt: 1767000000,
      notes: ['pool ocg: 2/6 ready'],
      limits: [
        {
          id: 'sonnet-daily',
          label: 'Claude Sonnet daily',
          scope: { scope: 'model', model: 'anthropic/claude-sonnet-4.5' },
          unit: 'requests',
          used: 7,
          limit: 50,
          remaining: 43,
          resetsAt: 1798761600,
          window: 'day',
          source: 'config'
        }
      ]
    }
  ])
})

it('keeps cost in raw cents and every other scope', () => {
  const parsed = providerLimits({
    'n0safe/usage': [
      report([
        {
          id: 'group-cost',
          label: 'Pool spend',
          scope: { scope: 'group', name: 'ocg' },
          unit: 'cost',
          used: 120,
          limit: 500
        },
        {
          id: 'all-tokens',
          label: 'All tokens',
          scope: { scope: 'provider' },
          unit: 'tokens',
          used: 1000,
          limit: 2000
        }
      ])
    ]
  })
  expect(parsed?.[0]?.limits).toEqual([
    {
      id: 'group-cost',
      label: 'Pool spend',
      scope: { scope: 'group', name: 'ocg' },
      unit: 'cost',
      used: 120,
      limit: 500
    },
    {
      id: 'all-tokens',
      label: 'All tokens',
      scope: { scope: 'provider' },
      unit: 'tokens',
      used: 1000,
      limit: 2000
    }
  ])
})

it('reports nothing for meta it cannot read instead of throwing', () => {
  expect(providerLimits(undefined)).toBeUndefined()
  expect(providerLimits(null)).toBeUndefined()
  expect(providerLimits('n0safe/usage')).toBeUndefined()
  expect(providerLimits([report([SONNET_DAILY])])).toBeUndefined()
  expect(providerLimits({ other: [report([SONNET_DAILY])] })).toBeUndefined()
  expect(providerLimits({ 'n0safe/usage': report([SONNET_DAILY]) })).toBeUndefined()
  expect(providerLimits({ 'n0safe/usage': [42] })).toBeUndefined()
  expect(providerLimits({ 'n0safe/usage': [report([])] })).toBeUndefined()
  // One report's unreadable count drops that report, never the readable ones beside it.
  expect(
    providerLimits({ 'n0safe/usage': [report([{ ...SONNET_DAILY, used: 'seven' }])] })
  ).toBeUndefined()
  expect(
    providerLimits({
      'n0safe/usage': [report([{ ...SONNET_DAILY, used: Number.NaN }]), report([SONNET_DAILY])]
    })?.map((entry) => entry.limits.length)
  ).toEqual([1])
})

it(`caps the reports at ${MAX_AGENT_SESSION_PROVIDER_LIMITS}`, () => {
  const reports = Array.from({ length: MAX_AGENT_SESSION_PROVIDER_LIMITS + 4 }, () =>
    report([SONNET_DAILY])
  )
  expect(providerLimits({ 'n0safe/usage': reports })).toHaveLength(
    MAX_AGENT_SESSION_PROVIDER_LIMITS
  )
})
