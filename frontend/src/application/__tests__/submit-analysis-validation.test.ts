import { submitAnalysis, AnalysisFailedError, NoCreditsError } from '../submit-analysis'
import { ApiError } from '@/infrastructure/http/client'
import { AnalysisUploadError } from '@/lib/errors/analysis-errors'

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
  signedUrl: 'http://127.0.0.1:54321/storage/v1/object/sign/analysis-files/x.enc',
  storagePath: 'user-1/x.enc',
  ivBase64: 'iv',
  encryptionKeyBase64: 'key',
}

const RAW_SERVER_ERROR =
  '<html><body>SQL failed: SELECT * FROM analyses; at /srv/app/dist/index.js:10:2</body></html>'

function params(file: File) {
  return { file, userId: 'user-1', isPlatino: false }
}

async function captureRejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
    throw new Error('expected rejection')
  } catch (error) {
    return error
  }
}

describe('submitAnalysis — validación previa a subir bytes', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    storage.uploadFileToStorage.mockResolvedValue(UPLOAD)
    storage.createAnalysisRecord.mockResolvedValue('analysis-1')
    storage.deleteAnalysisRecord.mockResolvedValue(undefined)
    storage.markAnalysisFailed.mockResolvedValue(undefined)
    analysisApi.runAnalysis.mockResolvedValue({ analysisId: 'analysis-1' })
  })

  it.each([
    ['archivo.txt', 'text/plain', 'texto de prueba'],
    ['archivo.pdf', 'image/png', '%PDF-1.7'],
    ['archivo.xls', 'application/vnd.ms-excel', 'xls'],
    ['archivo.pdf.exe', 'application/octet-stream', 'MZ'],
    ['archivo.pdf', 'application/pdf', ''],
  ])('rechaza %s (%s) sin subir a Storage, sin crear fila y sin llamar /v1/analyze', async (name, type, content) => {
    const file = new File([content], name, { type })

    await expect(submitAnalysis(params(file))).rejects.toBeInstanceOf(AnalysisUploadError)

    expect(storage.uploadFileToStorage).not.toHaveBeenCalled()
    expect(storage.createAnalysisRecord).not.toHaveBeenCalled()
    expect(analysisApi.runAnalysis).not.toHaveBeenCalled()
    expect(storage.markAnalysisFailed).not.toHaveBeenCalled()
  })

  it('guarda en analyses.file_type el MIME canónico aunque el navegador entregue type vacío', async () => {
    const file = new File(['fecha,descripcion,monto\n01/03/2026,COMPRA,-1000\n'], 'cartola.CSV', {
      type: '',
    })

    await submitAnalysis(params(file))

    expect(storage.uploadFileToStorage).toHaveBeenCalledTimes(1)
    const createArgs = storage.createAnalysisRecord.mock.calls[0]
    expect(createArgs[1]).toBe('cartola.CSV')
    expect(createArgs[2]).toBe('text/csv')
    expect(analysisApi.runAnalysis).toHaveBeenCalledWith(
      'analysis-1',
      expect.objectContaining({ storagePath: UPLOAD.storagePath }),
      undefined,
    )
  })

  it('si Storage falla por tamaño lanza AnalysisUploadError seguro sin texto crudo', async () => {
    storage.uploadFileToStorage.mockRejectedValue(new Error('Payload too large (413): max 10MB at /srv/storage'))

    const error = await captureRejection(
      submitAnalysis(params(new File(['%PDF-1.7'], 'cartola.pdf', { type: 'application/pdf' })))
    )

    expect(error).toBeInstanceOf(AnalysisUploadError)
    expect((error as Error).message).toContain('10 MB')
    expect((error as Error).message).not.toContain('/srv/storage')
    expect(storage.createAnalysisRecord).not.toHaveBeenCalled()
    expect(analysisApi.runAnalysis).not.toHaveBeenCalled()
  })

  it('si falla la creación de la fila no llama /v1/analyze ni filtra el error crudo', async () => {
    storage.createAnalysisRecord.mockRejectedValue(new Error(RAW_SERVER_ERROR))

    const error = await captureRejection(
      submitAnalysis(params(new File(['%PDF-1.7'], 'cartola.pdf', { type: 'application/pdf' })))
    )

    expect(error).toBeInstanceOf(AnalysisUploadError)
    expect((error as Error).message).not.toContain('<html>')
    expect((error as Error).message).not.toContain('SELECT')
    expect(analysisApi.runAnalysis).not.toHaveBeenCalled()
  })

  it('un error 500 crudo del servicio se traduce en AnalysisFailedError sin filtrar HTML/SQL', async () => {
    analysisApi.runAnalysis.mockRejectedValue(new ApiError(RAW_SERVER_ERROR, 500))

    const error = await captureRejection(
      submitAnalysis(params(new File(['%PDF-1.7'], 'cartola.pdf', { type: 'application/pdf' })))
    )

    expect(error).toBeInstanceOf(AnalysisFailedError)
    expect((error as Error).message).toMatch(/problema/i)
    expect((error as Error).message).not.toContain('<html>')
    expect((error as Error).message).not.toContain('SELECT')
    expect((error as Error).message).not.toContain('/srv/app')
    expect(storage.markAnalysisFailed).toHaveBeenCalledWith('analysis-1')
  })

  it('mantiene el flujo 402 → NoCreditsError con limpieza de fila y archivo', async () => {
    analysisApi.runAnalysis.mockRejectedValue(new ApiError('Sin créditos disponibles', 402))

    await expect(
      submitAnalysis(params(new File(['%PDF-1.7'], 'cartola.pdf', { type: 'application/pdf' })))
    ).rejects.toBeInstanceOf(NoCreditsError)

    expect(storage.markAnalysisFailed).toHaveBeenCalledWith('analysis-1')
    expect(storage.deleteAnalysisRecord).toHaveBeenCalledWith('analysis-1', UPLOAD.storagePath)
  })
})
