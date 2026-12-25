jest.mock('@/lib/supabase/client', () => ({
  createClient: jest.fn(() => ({
    auth: {
      getSession: jest.fn().mockResolvedValue({
        data: { session: { access_token: 'token-1' } },
        error: null,
      }),
    },
  })),
}))

import { runAnalysis } from './analysis-api'
import { AnalysisApiError, isNoCreditsError } from '@/lib/errors/analysis-errors'

const ENCRYPTION = {
  storagePath: 'user-1/cartola.pdf',
  ivBase64: 'iv',
  encryptionKeyBase64: 'key',
}

const RAW_HTML =
  '<html><body>SQL: SELECT * FROM auth.users WHERE id = 1; at /srv/app/dist/index.js:42:7</body></html>'

function response(body: unknown, status: number) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: `${status}`,
    json: jest.fn().mockResolvedValue(body),
  } as unknown as Response
}

async function captureRejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
    throw new Error('expected rejection')
  } catch (error) {
    return error
  }
}

describe('runAnalysis — mapeo seguro de errores HTTP y de red', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.restoreAllMocks()
  })

  afterAll(() => {
    global.fetch = originalFetch
  })

  it.each([
    [413, /10 MB/],
    [415, /PDF|CSV|xlsx/],
    [400, /cartola/i],
    [422, /movimientos/i],
    [500, /problema/i],
    [503, /no está disponible/i],
  ])('status %s se mapea a mensaje claro sin filtrar el body', async (status, pattern) => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(response({ error: RAW_HTML }, status)) as unknown as typeof fetch

    const error = await captureRejection(runAnalysis('analysis-1', ENCRYPTION))

    expect(error).toBeInstanceOf(AnalysisApiError)
    const apiError = error as AnalysisApiError
    expect(apiError.status).toBe(status)
    expect(apiError.message).toMatch(pattern)
    expect(apiError.message).not.toContain('<html>')
    expect(apiError.message).not.toContain('SELECT')
    expect(apiError.message).not.toContain('/srv/app')
    expect(apiError.message).not.toContain('index.js:42')
  })

  it('402 conserva el comportamiento de NoCreditsError', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(response({ error: 'Sin créditos disponibles' }, 402)) as unknown as typeof fetch

    const error = await captureRejection(runAnalysis('analysis-1', ENCRYPTION))
    expect(error).toBeInstanceOf(AnalysisApiError)
    expect((error as AnalysisApiError).code).toBe('no_credits')
    expect((error as Error).message).toMatch(/Sin créditos disponibles/)
    expect(isNoCreditsError(error)).toBe(true)
  })

  it('error de red se traduce a mensaje de conexión', async () => {
    global.fetch = jest
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch')) as unknown as typeof fetch

    const error = await captureRejection(runAnalysis('analysis-1', ENCRYPTION))
    expect(error).toBeInstanceOf(AnalysisApiError)
    expect((error as AnalysisApiError).code).toBe('network')
    expect((error as Error).message).toMatch(/conexión/i)
  })

  it('estado error del polling se traduce a archivo ilegible sin exponer IDs internos', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(response({ analysisId: 'analysis-1', status: 'queued' }, 202))
      .mockResolvedValueOnce(response({ id: 'analysis-1', status: 'error' }, 200)) as unknown as typeof fetch

    const error = await captureRejection(runAnalysis('analysis-1', ENCRYPTION))
    expect(error).toBeInstanceOf(AnalysisApiError)
    expect((error as AnalysisApiError).code).toBe('unreadable_file')
    expect((error as Error).message).toMatch(/movimientos/i)
    expect((error as Error).message).not.toContain('analysis-1')
  })

  it('abort se propaga como AbortError', async () => {
    const abort = new Error('The operation was aborted')
    abort.name = 'AbortError'
    global.fetch = jest.fn().mockRejectedValueOnce(abort) as unknown as typeof fetch

    const error = await captureRejection(runAnalysis('analysis-1', ENCRYPTION))
    expect((error as Error).name).toBe('AbortError')
  })
})
