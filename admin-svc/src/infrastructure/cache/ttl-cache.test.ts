import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_ADMIN_CACHE_TTL_MS, TtlCache, getAdminCacheTtlMs } from './ttl-cache.js'

describe('TtlCache', () => {
  it('reutiliza el valor dentro del TTL y recalcula al expirar', async () => {
    let now = 1_000
    const cache = new TtlCache({ ttlMs: 30_000, now: () => now })
    const compute = vi.fn(async () => ({ totalUsers: 150 }))

    const first = await cache.getOrCompute('dashboard', compute)
    const second = await cache.getOrCompute('dashboard', compute)
    expect(second).toBe(first)
    expect(second).toEqual({ totalUsers: 150 })
    expect(compute).toHaveBeenCalledTimes(1)

    now += 29_999
    await cache.getOrCompute('dashboard', compute)
    expect(compute).toHaveBeenCalledTimes(1)

    now += 1 // expira exactamente a los 30s
    const third = await cache.getOrCompute('dashboard', compute)
    expect(third).toEqual({ totalUsers: 150 })
    expect(compute).toHaveBeenCalledTimes(2)
  })

  it('no cachea errores y reintenta en la siguiente llamada', async () => {
    const cache = new TtlCache({ ttlMs: 30_000 })
    const failing = vi.fn().mockRejectedValueOnce(new Error('db down'))
    const ok = vi.fn().mockResolvedValue({ totalUsers: 5 })

    await expect(cache.getOrCompute('metrics', failing)).rejects.toThrow('db down')
    expect(cache.size).toBe(0)

    const value = await cache.getOrCompute('metrics', ok)
    expect(value).toEqual({ totalUsers: 5 })
    expect(ok).toHaveBeenCalledTimes(1)

    // Ya cacheado: no vuelve a llamar al compute.
    await cache.getOrCompute('metrics', ok)
    expect(ok).toHaveBeenCalledTimes(1)
  })

  it('deduplica llamadas concurrentes y no cachea si el compute lanza síncrono', async () => {
    const cache = new TtlCache({ ttlMs: 30_000 })
    const compute = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      return { ok: true }
    })

    const [a, b] = await Promise.all([
      cache.getOrCompute('same', compute),
      cache.getOrCompute('same', compute),
    ])
    expect(a).toBe(b)
    expect(compute).toHaveBeenCalledTimes(1)

    const syncThrow = () => {
      throw new Error('sync boom')
    }
    await expect(cache.getOrCompute('sync', syncThrow as never)).rejects.toThrow('sync boom')
    expect(cache.get('sync')).toBeUndefined()
  })

  it('ttl <= 0 desactiva el almacenamiento', async () => {
    const cache = new TtlCache({ ttlMs: 0, now: () => 100 })
    const compute = vi.fn(async () => ({ n: 1 }))
    await cache.getOrCompute('x', compute)
    await cache.getOrCompute('x', compute)
    expect(compute).toHaveBeenCalledTimes(2)
    expect(cache.size).toBe(0)
  })
})

describe('getAdminCacheTtlMs', () => {
  it('usa 30s por defecto y respeta ADMIN_METRICS_CACHE_TTL_MS válido', () => {
    expect(getAdminCacheTtlMs(undefined)).toBe(DEFAULT_ADMIN_CACHE_TTL_MS)
    expect(getAdminCacheTtlMs('')).toBe(DEFAULT_ADMIN_CACHE_TTL_MS)
    expect(getAdminCacheTtlMs('abc')).toBe(DEFAULT_ADMIN_CACHE_TTL_MS)
    expect(getAdminCacheTtlMs('-5')).toBe(DEFAULT_ADMIN_CACHE_TTL_MS)
    expect(getAdminCacheTtlMs('45000')).toBe(45_000)
    expect(getAdminCacheTtlMs('0')).toBe(0)
  })
})
