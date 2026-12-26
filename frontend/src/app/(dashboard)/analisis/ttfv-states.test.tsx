import '@testing-library/jest-dom'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const mockPush = jest.fn()
const mockRefresh = jest.fn()
const mockFrom = jest.fn()
const mockGetUser = jest.fn()
const mockTrackEvent = jest.fn()
const mockToastError = jest.fn()
const mockToast = jest.fn()

let creditsRow: { total: number; used: number } | null = { total: 5, used: 0 }

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
  useSearchParams: () => new URLSearchParams(''),
}))

jest.mock('sonner', () => {
  const toast = Object.assign((...args: unknown[]) => mockToast(...args), {
    error: (...args: unknown[]) => mockToastError(...args),
    success: jest.fn(),
  })
  return { toast }
})

jest.mock('@/lib/product-events', () => ({ trackEvent: (...args: unknown[]) => mockTrackEvent(...args) }))
jest.mock('@/lib/posthog', () => ({ capturePostHogEvent: jest.fn() }))

jest.mock('@/infrastructure/adapters/supabase-storage', () => ({
  uploadFileToStorage: jest.fn(),
  createAnalysisRecord: jest.fn(),
  deleteAnalysisRecord: jest.fn(),
  markAnalysisFailed: jest.fn(),
}))

jest.mock('@/infrastructure/http/analysis-api', () => ({
  runAnalysis: jest.fn(),
}))

jest.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: mockFrom,
    auth: { getUser: mockGetUser },
  }),
}))

// eslint-disable-next-line @typescript-eslint/no-require-imports
const storage = require('@/infrastructure/adapters/supabase-storage')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const analysisApi = require('@/infrastructure/http/analysis-api')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ApiError } = require('@/infrastructure/http/client')
import { AnalysisApiError, ANALYSIS_TIMEOUT_MESSAGE } from '@/lib/errors/analysis-errors'

import AnalisisPage from './page'

const UPLOAD = {
  signedUrl: 'http://127.0.0.1:54321/storage/v1/object/sign/analysis-files/x.enc',
  storagePath: 'user-1/x.enc',
  ivBase64: 'iv',
  encryptionKeyBase64: 'key',
}

const OK_RESULT = {
  analysisId: 'analysis-1',
  status: 'completed',
  totalTransactions: 12,
  anomaliesCount: 1,
  recoverableAmount: 15000,
  summary: '',
  bank: 'BCI',
  anomalies: [],
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function getFileInput(): HTMLInputElement {
  return document.getElementById('analysis-file') as HTMLInputElement
}

function validPdf(name = 'cartola.pdf'): File {
  return new File(['%PDF-1.7\n1 0 obj\n<<>>\nendobj\n'], name, { type: 'application/pdf' })
}

function selectFile(file: File) {
  fireEvent.change(getFileInput(), { target: { files: [file] } })
}

async function startAnalysis(fileName = 'cartola.pdf') {
  render(<AnalisisPage />)
  await waitFor(() => expect(mockFrom).toHaveBeenCalledWith('credits'))
  selectFile(validPdf(fileName))
  await screen.findByText(fileName)
  fireEvent.click(screen.getByRole('button', { name: /Analizar ahora \(usa 1 crédito\)/i }))
}

function currentStepItem(): HTMLElement {
  const current = document.querySelector('li[aria-current="step"]') as HTMLElement | null
  expect(current).not.toBeNull()
  return current as HTMLElement
}

describe('/analisis — TTFV percibido con etapas reales y sin spinners eternos', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    creditsRow = { total: 5, used: 0 }
    mockFrom.mockImplementation((table: string) => {
      if (table === 'credits') {
        return {
          select: () => ({
            single: async () => ({ data: creditsRow, error: null }),
          }),
        }
      }
      throw new Error(`Tabla inesperada: ${table}`)
    })
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    storage.uploadFileToStorage.mockResolvedValue(UPLOAD)
    storage.createAnalysisRecord.mockResolvedValue('analysis-1')
    storage.markAnalysisFailed.mockResolvedValue(undefined)
    storage.deleteAnalysisRecord.mockResolvedValue(undefined)
    analysisApi.runAnalysis.mockResolvedValue(OK_RESULT)
  })

  it('muestra solo etapas reales en role="status", progreso indeterminado y cero avance automático por timers', async () => {
    const intervalSpy = jest.spyOn(global, 'setInterval')
    try {
      const uploadDeferred = deferred<typeof UPLOAD>()
      const recordDeferred = deferred<string>()
      const runDeferred = deferred<typeof OK_RESULT>()

      storage.uploadFileToStorage.mockReturnValue(uploadDeferred.promise)
      storage.createAnalysisRecord.mockReturnValue(recordDeferred.promise)
      analysisApi.runAnalysis.mockImplementation(
        (
          _id: string,
          _enc: unknown,
          _signal: unknown,
          onQueued?: () => void,
          onStatus?: (s: string) => void
        ) => {
          ;(analysisApi.runAnalysis as unknown as { lastCbs?: unknown }).lastCbs = { onQueued, onStatus }
          return runDeferred.promise
        }
      )

      render(<AnalisisPage />)
      await waitFor(() => expect(mockFrom).toHaveBeenCalledWith('credits'))
      selectFile(validPdf())
      await screen.findByText('cartola.pdf')
      fireEvent.click(screen.getByRole('button', { name: /Analizar ahora/i }))

      // 1) Subiendo archivo: etapa real inicial, solo 3 macro-pasos en la lista.
      expect(await screen.findByText('Estamos revisando tu cartola')).toBeInTheDocument()
      expect(screen.getByRole('status')).toHaveTextContent(/Cifrando y subiendo tu cartola/)
      expect(currentStepItem()).toHaveTextContent('Subiendo archivo')
      expect(screen.getByRole('progressbar', { name: /Progreso del análisis/i })).not.toHaveAttribute('aria-valuenow')
      expect(screen.getAllByRole('listitem')).toHaveLength(3)
      expect(document.body.textContent).not.toMatch(/Consultando IA|% · paso/)
      expect(document.body.textContent).not.toMatch(/Extrayendo transacciones|Leyendo el archivo/)

      // En la vista `analyzing` ya montada (reloj elapsed ya creado), no se crea
      // ningún nuevo setInterval para simular progreso mientras espera callbacks.
      intervalSpy.mockClear()
      await new Promise((r) => setTimeout(r, 30))
      expect(intervalSpy).not.toHaveBeenCalled()
      expect(currentStepItem()).toHaveTextContent('Subiendo archivo')

      // 2) Sube bytes a Storage, pasa a creación de registro.
      uploadDeferred.resolve(UPLOAD)
      await waitFor(() => {
        expect(screen.getByRole('status')).toHaveTextContent(/Cartola subida\. Registrando tu análisis/)
      })

      // 3) Fila creada → envía a /v1/analyze (POST encolado en curso).
      recordDeferred.resolve('analysis-1')
      await waitFor(() => {
        expect(screen.getByRole('status')).toHaveTextContent(/Enviando tu cartola al servicio de análisis/)
      })
      expect(currentStepItem()).toHaveTextContent('Analizando movimientos')
      expect(document.querySelectorAll('li[aria-current="step"]')).toHaveLength(1)

      // 4) POST aceptado (202) → onQueued → etapa encolado.
      const cbs = (analysisApi.runAnalysis as unknown as { lastCbs: { onQueued: () => void; onStatus: (s: string) => void } }).lastCbs
      act(() => {
        cbs.onQueued()
      })
      await waitFor(() => {
        expect(screen.getByRole('status')).toHaveTextContent(/Análisis encolado en el servidor/)
      })

      // 5) Polling reporta status real `processing` del worker.
      act(() => {
        cbs.onStatus('processing')
      })
      await waitFor(() => {
        expect(screen.getByRole('status')).toHaveTextContent(/El motor está analizando tus movimientos/)
      })

      // 6) Resultado terminal real → pantalla de resultado (etapa Listo alcanzada).
      runDeferred.resolve(OK_RESULT)
      expect(await screen.findByRole('heading', { name: /Resultado de tu cartola/i })).toBeInTheDocument()
    } finally {
      intervalSpy.mockRestore()
    }
  })

  it('timeout del backend no marca failed en DB, muestra role="alert" accionable con opciones de historial y reintento', async () => {
    analysisApi.runAnalysis.mockRejectedValue(
      new AnalysisApiError('timeout', ANALYSIS_TIMEOUT_MESSAGE)
    )
    await startAnalysis()

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByRole('heading', { name: /Tu análisis sigue en proceso/i })).toBeInTheDocument()
    expect(alert).toHaveTextContent(/tardando más de lo esperado/i)
    expect(alert).toHaveTextContent(/cartola\.pdf/)

    // No se corrompe el estado en DB (worker sigue procesando).
    expect(storage.markAnalysisFailed).not.toHaveBeenCalled()

    // Opción primaria de seguimiento en historial vivo.
    fireEvent.click(screen.getByRole('button', { name: /Seguir en el historial/i }))
    expect(mockPush).toHaveBeenCalledWith('/historial/analysis-1')
  })

  it('AnalysisFailedError de servicio: error inline role="alert" con reintento que conserva el archivo seleccionado', async () => {
    analysisApi.runAnalysis
      .mockRejectedValueOnce(new AnalysisApiError('service_unavailable', 'El servicio de análisis no está disponible en este momento. Tus créditos no fueron consumidos; intenta nuevamente en unos minutos.', 503))
      .mockResolvedValueOnce(OK_RESULT)

    await startAnalysis()

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByRole('heading', { name: /El servicio no está disponible/i })).toBeInTheDocument()
    expect(alert).toHaveTextContent(/Archivo seleccionado:/)
    expect(alert).toHaveTextContent(/cartola\.pdf/)
    // Nunca texto crudo ni afirmaciones genéricas falsas de "el servicio no respondió" hardcodeadas.
    expect(document.body.textContent).not.toContain('El archivo se subió correctamente, pero el servicio no respondió')

    const retryButtons = screen.getAllByRole('button', { name: /Intentar de nuevo con este archivo/i })
    expect(retryButtons).toHaveLength(1) // sin duplicados
    fireEvent.click(retryButtons[0])

    // No se llamó resetForm: se vuelve a analizar directamente sin re-seleccionar archivo.
    await waitFor(() => expect(analysisApi.runAnalysis).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole('heading', { name: /Resultado de tu cartola/i })).toBeInTheDocument()
  })

  it('error de subida a Storage conserva el archivo seleccionado y ofrece reintento inmediato desde /analisis', async () => {
    storage.uploadFileToStorage
      .mockRejectedValueOnce(new Error('network upload failed'))
      .mockResolvedValue(UPLOAD)

    await startAnalysis()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveAttribute('id', 'analysis-file-error')
    expect(alert).toHaveTextContent(/sin volver a elegir el archivo/i)
    // Archivo sigue seleccionado → botón Analizar ahora disponible inmediatamente.
    const analyzeButton = screen.getByRole('button', { name: /Analizar ahora/i })
    expect(analyzeButton).toBeEnabled()
    expect(screen.getByText('cartola.pdf')).toBeInTheDocument()

    fireEvent.click(analyzeButton)
    await waitFor(() => expect(analysisApi.runAnalysis).toHaveBeenCalledTimes(1))
    expect(await screen.findByRole('heading', { name: /Resultado de tu cartola/i })).toBeInTheDocument()
  })

  it('NoCreditsError redirige a /precios con motivo y muestra mensaje claro (sin consumir ni perder estado limpio)', async () => {
    analysisApi.runAnalysis.mockRejectedValue(new ApiError('Sin créditos disponibles', 402))
    await startAnalysis()

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/precios?motivo=sin-creditos'))
    expect(mockToastError).toHaveBeenCalledWith(expect.stringMatching(/créditos disponibles/i))
    expect(screen.getByRole('heading', { name: /Auditar una cartola/i })).toBeInTheDocument()
  })

  it('cancelar durante el análisis vuelve a subida conservando archivo y sin mostrar error de fallo', async () => {
    analysisApi.runAnalysis.mockImplementation(
      (_id: string, _enc: unknown, signal?: AbortSignal) =>
        new Promise((_, reject) => {
          signal?.addEventListener('abort', () => {
            const err = new Error('aborted')
            err.name = 'AbortError'
            reject(err)
          })
        })
    )

    await startAnalysis()
    await screen.findByText('Estamos revisando tu cartola')

    fireEvent.click(screen.getByRole('button', { name: /Cancelar análisis/i }))

    expect(await screen.findByRole('heading', { name: /Auditar una cartola/i })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('cartola.pdf')).toBeInTheDocument()
  })
})
