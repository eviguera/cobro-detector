import { ApiError } from '@/infrastructure/http/client'
import {
  ANALYSIS_TIMEOUT_MESSAGE,
  AnalysisApiError,
  AnalysisUploadError,
  isNoCreditsError,
  mapStatusToAnalysisError,
  mapUploadError,
  toFacingAnalysisError,
} from './analysis-errors'

const RAW_SERVER_BODY =
  '<html><body>SQL error: SELECT password FROM auth.users; at /srv/services/analysis/src/index.ts:42:7</body></html>'

describe('mapStatusToAnalysisError', () => {
  it.each([
    [400, 'unreadable_file', /cartola|archivo/i],
    [402, 'no_credits', /Sin créditos disponibles/],
    [413, 'file_too_large', /10 MB/],
    [415, 'unsupported_file', /PDF|CSV|xlsx/],
    [422, 'unreadable_file', /movimientos/i],
    [429, 'rate_limited', /intento/i],
    [500, 'server_error', /créditos|problema/i],
    [503, 'service_unavailable', /no está disponible/i],
  ])('status %s → código %s con mensaje claro', (status, code, pattern) => {
    const mapped = mapStatusToAnalysisError(status)
    expect(mapped.code).toBe(code)
    expect(mapped.title.trim().length).toBeGreaterThan(5)
    expect(mapped.message).toMatch(pattern)
    expect(mapped.message).not.toContain('<html>')
  })
})

describe('toFacingAnalysisError — nunca filtra texto crudo del servidor', () => {
  it('mapea ApiError por status sin usar el body crudo', () => {
    for (const status of [400, 413, 415, 422, 500]) {
      const result = toFacingAnalysisError(new ApiError(RAW_SERVER_BODY, status, { raw: RAW_SERVER_BODY }))
      expect(result.message).not.toContain('<html>')
      expect(result.message).not.toContain('SELECT')
      expect(result.message).not.toContain('/srv/services')
      expect(result.message).not.toContain('index.ts:42')
    }
  })

  it('preserva 402 como no_credits', () => {
    const error = new ApiError('Sin créditos disponibles', 402)
    const result = toFacingAnalysisError(error)
    expect(result.code).toBe('no_credits')
    expect(result.message).toContain('Sin créditos disponibles')
    expect(isNoCreditsError(error)).toBe(true)
  })

  it('reconoce AnalysisApiError no_credits', () => {
    const error = new AnalysisApiError('no_credits', 'Sin créditos disponibles. Compra un plan para continuar.', 402)
    expect(isNoCreditsError(error)).toBe(true)
  })

  it('mapea error de red a mensaje de conexión', () => {
    const result = toFacingAnalysisError(new TypeError('Failed to fetch'))
    expect(result.code).toBe('network')
    expect(result.message).toMatch(/conexión/i)
  })

  it('mapea el timeout propio sin filtrar detalles', () => {
    const result = toFacingAnalysisError(new Error(ANALYSIS_TIMEOUT_MESSAGE))
    expect(result.code).toBe('timeout')
    expect(result.message).toBe(ANALYSIS_TIMEOUT_MESSAGE)
  })

  it('cualquier Error desconocido cae en mensaje genérico seguro', () => {
    const result = toFacingAnalysisError(new Error(RAW_SERVER_BODY))
    expect(result.code).toBe('unknown')
    expect(result.message).not.toContain('<html>')
    expect(result.message).not.toContain('SELECT')
    expect(result.message).not.toContain('/srv/services')
  })

  it('AnalysisUploadError conserva solo mensajes propios ya traducidos', () => {
    const validation = new AnalysisUploadError('unsupported_extension', 'El formato .exe no está soportado.')
    expect(toFacingAnalysisError(validation).message).toBe('El formato .exe no está soportado.')

    const upload = new AnalysisUploadError('upload_failed', RAW_SERVER_BODY)
    // Un mensaje no reconocido se reemplaza por el copy seguro del código.
    expect(toFacingAnalysisError(upload).message).not.toContain('SELECT')
  })
})

describe('mapUploadError', () => {
  it('clasifica rechazo por tamaño sin exponer el texto original', () => {
    const mapped = mapUploadError(new Error('Payload too large: 413 entity too large'))
    expect(mapped.code).toBe('file_too_large')
    expect(mapped.message).toContain('10 MB')
    expect(mapped.message).not.toContain('Payload too large')
  })

  it('oculta errores crudos de Supabase/Postgres', () => {
    const mapped = mapUploadError(new Error('duplicate key value violates unique constraint at /srv/app'))
    expect(mapped.code).toBe('upload_failed')
    expect(mapped.message).not.toContain('duplicate key')
    expect(mapped.message).not.toContain('/srv/app')
  })

  it('usa un mensaje específico si falla el registro del análisis', () => {
    const mapped = mapUploadError(new Error('permission denied for table analyses'), 'record_failed')
    expect(mapped.message).toMatch(/guardar tu análisis/i)
    expect(mapped.message).not.toContain('permission denied')
  })
})
