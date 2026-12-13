import {
  MAX_STORAGE_PATH_LENGTH,
  validateOwnedStoragePath,
  clampSignedUrlTtl,
} from './storage-path'

describe('validateOwnedStoragePath', () => {
  const userId = 'user-123'

  it('acepta una ruta propia bien formada', () => {
    const r = validateOwnedStoragePath(userId, `${userId}/123-file.enc`)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.path).toBe(`${userId}/123-file.enc`)
  })

  it('rechaza path no string o vacío', () => {
    expect(validateOwnedStoragePath(userId, undefined).ok).toBe(false)
    expect(validateOwnedStoragePath(userId, null).ok).toBe(false)
    expect(validateOwnedStoragePath(userId, 42).ok).toBe(false)
    expect(validateOwnedStoragePath(userId, '').ok).toBe(false)
  })

  it('rechaza path fuera del prefijo del usuario (IDOR)', () => {
    const r = validateOwnedStoragePath(userId, 'other-user/secret.enc')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/espacio del usuario/)
  })

  it('rechaza path traversal y segmentos relativos', () => {
    expect(validateOwnedStoragePath(userId, `${userId}/../etc/passwd`).ok).toBe(false)
    expect(validateOwnedStoragePath(userId, `${userId}/./file.enc`).ok).toBe(false)
    expect(validateOwnedStoragePath(userId, `${userId}/a/../b.enc`).ok).toBe(false)
  })

  it('rechaza path absoluto y caracteres de control/backslash', () => {
    expect(validateOwnedStoragePath(userId, `/${userId}/file.enc`).ok).toBe(false)
    expect(validateOwnedStoragePath(userId, `${userId}\\file.enc`).ok).toBe(false)
    expect(validateOwnedStoragePath(userId, `${userId}/file\u0000.enc`).ok).toBe(false)
  })

  it('rechaza path demasiado largo', () => {
    const long = `${userId}/` + 'a'.repeat(MAX_STORAGE_PATH_LENGTH)
    expect(validateOwnedStoragePath(userId, long).ok).toBe(false)
  })
})

describe('clampSignedUrlTtl', () => {
  it('usa fallback para valores no numéricos', () => {
    expect(clampSignedUrlTtl(undefined, 3600)).toBe(3600)
    expect(clampSignedUrlTtl('abc', 600)).toBe(600)
    expect(clampSignedUrlTtl(NaN, 100)).toBe(100)
  })

  it('clampea a [60, 3600]', () => {
    expect(clampSignedUrlTtl(10, 3600)).toBe(60)
    expect(clampSignedUrlTtl(9999, 3600)).toBe(3600)
    expect(clampSignedUrlTtl(300, 3600)).toBe(300)
  })

  it('trunca decimales', () => {
    expect(clampSignedUrlTtl(120.9, 3600)).toBe(120)
  })
})