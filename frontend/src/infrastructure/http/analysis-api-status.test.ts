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

describe('runAnalysis — estados reales del polling y espera abortable', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  it('reporta por onStatusChange los status reales pending → processing → completed durante el polling', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(response({ analysisId: 'analysis-1', status: 'queued' }, 202))
      .mockResolvedValueOnce(response({ id: 'analysis-1', status: 'pending' }, 200))
      .mockResolvedValueOnce(response({ id: 'analysis-1', status: 'processing' }, 200))
      .mockResolvedValueOnce(
        response(
          {
            id: 'analysis-1',
            status: 'completed',
            total_transactions: 3,
            anomalies_count: 1,
            recoverable_amount: 5000,
            bank: 'BCI',
          },
          200
        )
      ) as unknown as typeof fetch

    const statuses: string[] = []
    const promise = runAnalysis(
      'analysis-1',
      ENCRYPTION,
      undefined,
      undefined,
      (status) => statuses.push(status)
    )

    await jest.advanceTimersByTimeAsync(3000)
    await jest.advanceTimersByTimeAsync(3000)
    const result = await promise

    expect(statuses).toEqual(['pending', 'processing', 'completed'])
    expect(result.analysisId).toBe('analysis-1')
  })

  it('un abort durante la espera entre polls rechaza de inmediato sin esperar 3 segundos', async () => {
    jest.useRealTimers()
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(response({ analysisId: 'analysis-1', status: 'queued' }, 202))
      .mockResolvedValueOnce(response({ id: 'analysis-1', status: 'pending' }, 200)) as unknown as typeof fetch

    const controller = new AbortController()
    const promise = runAnalysis('analysis-1', ENCRYPTION, controller.signal)

    // Espera a que el primer GET complete y entre al sleep de 3s.
    await new Promise((r) => setTimeout(r, 20))
    const startedAbort = Date.now()
    controller.abort()

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
    expect(Date.now() - startedAbort).toBeLessThan(500)
  })
})
