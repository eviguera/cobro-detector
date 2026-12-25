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

const ENCRYPTION = {
  storagePath: 'user-1/cartola.pdf',
  ivBase64: 'iv',
  encryptionKeyBase64: 'key',
}

function response(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 202 ? 'Accepted' : 'OK',
    json: jest.fn().mockResolvedValue(body),
  } as unknown as Response
}

describe('runAnalysis — callback de encolado real', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.restoreAllMocks()
  })

  afterAll(() => {
    global.fetch = originalFetch
  })

  it('llama a onQueued solo después de que POST /v1/analyze es aceptado', async () => {
    const calls: string[] = []
    global.fetch = jest
      .fn()
      .mockImplementationOnce(async () => {
        calls.push('POST /v1/analyze')
        return response({ analysisId: 'analysis-1', status: 'queued', message: 'queued' }, 202)
      })
      .mockImplementationOnce(async () => {
        calls.push('GET /v1/analyses/analysis-1')
        return response({
          id: 'analysis-1',
          status: 'completed',
          total_transactions: 2,
          anomalies_count: 1,
          recoverable_amount: 1000,
          ai_summary: '',
          bank: 'Banco',
        })
      }) as unknown as typeof fetch

    const onQueued = jest.fn(() => calls.push('onQueued'))
    const result = await runAnalysis('analysis-1', ENCRYPTION, undefined, onQueued)

    expect(result.analysisId).toBe('analysis-1')
    expect(calls).toEqual(['POST /v1/analyze', 'onQueued', 'GET /v1/analyses/analysis-1'])
    expect(onQueued).toHaveBeenCalledTimes(1)
  })

  it('no llama a onQueued si el encolado falla y propaga el error', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(
      response({ error: 'Sin créditos disponibles' }, 402)
    ) as unknown as typeof fetch

    const onQueued = jest.fn()
    await expect(runAnalysis('analysis-1', ENCRYPTION, undefined, onQueued)).rejects.toThrow(
      'Sin créditos disponibles'
    )
    expect(onQueued).not.toHaveBeenCalled()
  })

  it('si onQueued lanza, el polling continúa', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(
        response({ analysisId: 'analysis-1', status: 'queued', message: 'queued' }, 202)
      )
      .mockResolvedValueOnce(
        response({
          id: 'analysis-1',
          status: 'completed',
          total_transactions: 1,
          anomalies_count: 0,
          recoverable_amount: 0,
          ai_summary: '',
          bank: '',
        })
      ) as unknown as typeof fetch

    await expect(
      runAnalysis('analysis-1', ENCRYPTION, undefined, () => {
        throw new Error('analytics down')
      })
    ).resolves.toMatchObject({ analysisId: 'analysis-1' })
  })
})
