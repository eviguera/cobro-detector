export interface TtlCacheOptions {
  ttlMs: number
  /** Reloj inyectable para tests; por defecto Date.now. */
  now?: () => number
}

interface CacheEntry {
  value: unknown
  expiresAt: number
}

/**
 * Caché en memoria con TTL para lecturas agregadas costosas. No cachea
 * errores ni valores rechazados: si `compute` falla, la próxima llamada
 * vuelve a intentar.
 */
export class TtlCache {
  private readonly ttlMs: number
  private readonly now: () => number
  private readonly entries = new Map<string, CacheEntry>()
  private readonly inflight = new Map<string, Promise<unknown>>()

  constructor(options: TtlCacheOptions) {
    this.ttlMs = options.ttlMs
    this.now = options.now ?? (() => Date.now())
  }

  get<T>(key: string): T | undefined {
    const entry = this.entries.get(key)
    if (!entry) return undefined
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key)
      return undefined
    }
    return entry.value as T
  }

  set<T>(key: string, value: T): void {
    if (this.ttlMs <= 0) return
    this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs })
  }

  async getOrCompute<T>(key: string, compute: () => Promise<T>): Promise<T> {
    const cached = this.get<T>(key)
    if (cached !== undefined) return cached

    // Dedupe de llamadas concurrentes para la misma key.
    const pending = this.inflight.get(key)
    if (pending) return pending as Promise<T>

    const promise = Promise.resolve()
      .then(compute)
      .then((value) => {
        this.set(key, value)
        return value
      })
      .finally(() => {
        this.inflight.delete(key)
      })

    this.inflight.set(key, promise)
    return promise
  }

  clear(): void {
    this.entries.clear()
    this.inflight.clear()
  }

  get size(): number {
    return this.entries.size
  }
}

export const DEFAULT_ADMIN_CACHE_TTL_MS = 30_000

export function getAdminCacheTtlMs(envValue = process.env.ADMIN_METRICS_CACHE_TTL_MS): number {
  if (envValue === undefined || envValue.trim() === '') return DEFAULT_ADMIN_CACHE_TTL_MS
  const parsed = Number.parseInt(envValue, 10)
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_ADMIN_CACHE_TTL_MS
  return parsed
}
