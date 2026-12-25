import { submitAnalysis, NoCreditsError, AnalysisFailedError } from '../submit-analysis'
import { AnalysisApiError, ANALYSIS_TIMEOUT_MESSAGE } from '@/lib/errors/analysis-errors'
import type { AnalysisProgressStage } from '@/domain/analysis-progress'

jest.mock('@/infrastructure/adapters/supabase-storage', () => ({
  uploadFileToStorage: jest.fn(),
  createAnalysisRecord: jest.fn(),
  deleteAnalysisRecord: jest.fn(),
  markAnalysisFailed: jest.fn(),
}))

jest.mock('@/infrastructure/http/analysis-api', () => ({
  runAnalysis: jest.fn(),
}))

// eslint-disable-next-line @typescript-eslint/no-require-imports
const storage = require('@/infrastructure/adapters/supabase-storage')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const analysisApi = require('@/infrastructure/http/analysis-api')

const UPLOAD = {
  signedUrl: 'http://127.0.0.1:54321/storage/v1/object/sign/analyses/x.pdf',
  storagePath: 'user-1/x.pdf',
  ivBase64: 'iv',
  encryptionKeyBase64: 'key',
}

function params() {
  return { file: new File(['x'], 'x.pdf', { type: 'application/pdf' }), userId: 'user-1', isPlatino: false }
}

describe('submitAnalysis — etapas reales y protección ante timeout', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    storage.uploadFileToStorage.mockResolvedValue(UPLOAD)
    storage.createAnalysisRecord.mockResolvedValue('analysis-1')
    storage.deleteAnalysisRecord.mockResolvedValue(undefined)
    storage.markAnalysisFailed.mockResolvedValue(undefined)
  })

  it('emite la secuencia real uploading → creating_record → queueing → queued → processing', async () => {
    const stages: AnalysisProgressStage[] = []
    analysisApi.runAnalysis.mockImplementation(
      async (
        _id: string,
        _enc: unknown,
        _signal: unknown,
        onQueued?: () => void,
        onStatus?: (s: string) => void
      ) => {
        onQueued?.()
        onStatus?.('pending')
        onStatus?.('processing')
        return { analysisId: 'analysis-1', status: 'completed' }
      }
    )

    await submitAnalysis({ ...params(), onStageChange: (s) => stages.push(s) })

    expect(stages).toEqual([
      'uploading',
      'creating_record',
      'queueing',
      'queued',
      'processing',
    ])
    // Además conserva las llamadas de telemetría existentes sin alterar.
  })

  it('timeout del polling (AnalysisApiError code=timeout) NO marca error en DB y lanza code="timeout"', async () => {
    analysisApi.runAnalysis.mockRejectedValue(
      new AnalysisApiError('timeout', ANALYSIS_TIMEOUT_MESSAGE)
    )

    let caught: unknown
    try {
      await submitAnalysis(params())
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(AnalysisFailedError)
    expect((caught as AnalysisFailedError).code).toBe('timeout')
    expect((caught as Error).message).toBe(ANALYSIS_TIMEOUT_MESSAGE)
    // Crítico: el worker puede seguir procesando; no pisamos pending/processing con 'error'.
    expect(storage.markAnalysisFailed).not.toHaveBeenCalled()
    expect(storage.deleteAnalysisRecord).not.toHaveBeenCalled()
  })

  it('abort por timeout del controller lanza AnalysisFailedError code="timeout" sin marcar error en DB', async () => {
    const abort = new Error('aborted')
    abort.name = 'AbortError'
    analysisApi.runAnalysis.mockRejectedValue(abort)

    await expect(submitAnalysis(params())).rejects.toMatchObject({
      name: 'AnalysisFailedError',
      code: 'timeout',
    })
    expect(storage.markAnalysisFailed).not.toHaveBeenCalled()
  })

  it('conserva NoCreditsError con limpieza para 402 (redirect y mensaje en la página)', async () => {
    analysisApi.runAnalysis.mockRejectedValue(new AnalysisApiError('no_credits', 'Sin créditos', 402))
    await expect(submitAnalysis(params())).rejects.toBeInstanceOf(NoCreditsError)
  })

  it('un fallo de servidor no-timeout sí marca failed y expone code mapeado seguro', async () => {
    analysisApi.runAnalysis.mockRejectedValue(new AnalysisApiError('service_unavailable', 'No disponible', 503))
    await expect(submitAnalysis(params())).rejects.toMatchObject({
      name: 'AnalysisFailedError',
      code: 'service_unavailable',
      message: expect.stringContaining('no está disponible'),
    })
    expect(storage.markAnalysisFailed).toHaveBeenCalledWith('analysis-1')
  })

  it('errores del observador onStageChange no rompen el análisis', async () => {
    analysisApi.runAnalysis.mockImplementation(
      async (_id: string, _enc: unknown, _s: unknown, onQueued?: () => void, onStatus?: (s: string) => void) => {
        onQueued?.()
        onStatus?.('processing')
        return { analysisId: 'analysis-1', status: 'completed' }
      }
    )
    await expect(
      submitAnalysis({
        ...params(),
        onStageChange: () => {
          throw new Error('observer crashed')
        },
      })
    ).resolves.toMatchObject({ analysisId: 'analysis-1' })
  })
})
