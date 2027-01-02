const DEFAULT_TIMEOUT_MS = 10_000

export type MarketplaceFetchLimits = {
  label: string
  maxBytes: number
  timeoutMs?: number
  signal?: AbortSignal
}

function timeoutSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal ? AbortSignal.any([timeout, signal]) : timeout
}

function assertAllowedUrl(url: string, allowedOrigins: readonly string[]): URL {
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' || !allowedOrigins.includes(parsed.origin)) {
    throw new Error('marketplace-url-rejected')
  }
  return parsed
}

async function readBounded(
  fetcher: typeof fetch,
  url: string,
  allowedOrigins: readonly string[],
  limits: MarketplaceFetchLimits
): Promise<Uint8Array> {
  assertAllowedUrl(url, allowedOrigins)
  const response = await fetcher(url, {
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    headers: { 'User-Agent': 'orca-skills-marketplace', Accept: '*/*' },
    signal: timeoutSignal(limits.timeoutMs ?? DEFAULT_TIMEOUT_MS, limits.signal)
  })
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined)
    throw new Error(`${limits.label} request failed with HTTP ${response.status}`)
  }
  const declared = Number(response.headers.get('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > limits.maxBytes) {
    void response.body?.cancel().catch(() => undefined)
    throw new Error(`${limits.label} response exceeds its size limit`)
  }
  if (!response.body) {
    throw new Error(`${limits.label} response has no body`)
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) {
      break
    }
    total += chunk.value.byteLength
    if (total > limits.maxBytes) {
      await reader.cancel()
      throw new Error(`${limits.label} response exceeds its size limit`)
    }
    chunks.push(chunk.value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

export async function fetchMarketplaceBytes(
  fetcher: typeof fetch,
  url: string,
  allowedOrigins: readonly string[],
  limits: MarketplaceFetchLimits
): Promise<Uint8Array> {
  return readBounded(fetcher, url, allowedOrigins, limits)
}

export async function fetchMarketplaceText(
  fetcher: typeof fetch,
  url: string,
  allowedOrigins: readonly string[],
  limits: MarketplaceFetchLimits
): Promise<string> {
  return new TextDecoder().decode(await readBounded(fetcher, url, allowedOrigins, limits))
}

export async function fetchMarketplaceJson(
  fetcher: typeof fetch,
  url: string,
  allowedOrigins: readonly string[],
  limits: MarketplaceFetchLimits
): Promise<unknown> {
  const text = await fetchMarketplaceText(fetcher, url, allowedOrigins, limits)
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`invalid ${limits.label} response`)
  }
}

/** Runs jobs with a small fixed concurrency; results keep input order. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results: R[] = []
  let next = 0
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    for (;;) {
      const index = next
      next += 1
      if (index >= items.length) {
        return
      }
      results[index] = await worker(items[index], index)
    }
  })
  await Promise.all(runners)
  return results
}

function stripControlCharacters(value: string): string {
  let out = ''
  for (const char of value) {
    const code = char.charCodeAt(0)
    if (code === 9 || code === 10 || code === 13 || code >= 32) {
      out += char
    }
  }
  return out
}

export function cleanMarketplaceText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') {
    return ''
  }
  return stripControlCharacters(value).trim().slice(0, maxLength)
}

export function marketplaceNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

export function marketplaceStringList(value: unknown, maxItems = 16): string[] {
  if (!Array.isArray(value)) {
    return []
  }
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of value) {
    const text = cleanMarketplaceText(item, 80)
    const key = text.toLowerCase()
    if (!text || seen.has(key)) {
      continue
    }
    seen.add(key)
    out.push(text)
    if (out.length >= maxItems) {
      break
    }
  }
  return out
}
