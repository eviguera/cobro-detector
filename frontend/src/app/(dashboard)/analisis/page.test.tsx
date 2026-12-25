import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const mockPush = jest.fn()
const mockRefresh = jest.fn()
const mockFrom = jest.fn()
const mockRpc = jest.fn()
const mockGetUser = jest.fn()
let creditsRow: { total: number; used: number } | null = { total: 1, used: 0 }

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
  useSearchParams: () => new URLSearchParams(''),
}))

jest.mock('sonner', () => {
  const toast = Object.assign(jest.fn(), { error: jest.fn(), success: jest.fn() })
  return { toast }
})

jest.mock('@/lib/product-events', () => ({ trackEvent: jest.fn() }))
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
    rpc: mockRpc,
    auth: { getUser: mockGetUser },
  }),
}))

// eslint-disable-next-line @typescript-eslint/no-require-imports
const storage = require('@/infrastructure/adapters/supabase-storage')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const analysisApi = require('@/infrastructure/http/analysis-api')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { trackEvent } = require('@/lib/product-events')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { capturePostHogEvent } = require('@/lib/posthog')

import AnalisisPage from './page'
import { SAMPLE_ANALYSIS_DISCLAIMER, SAMPLE_ANALYSIS_TITLE } from '@/domain/demo/sample-analysis'

const UPLOAD = {
  signedUrl: 'http://127.0.0.1:54321/storage/v1/object/sign/analysis-files/x.enc',
  storagePath: 'user-1/x.enc',
  ivBase64: 'iv',
  encryptionKeyBase64: 'key',
}

const OK_RESULT = {
  analysisId: 'analysis-1',
  status: 'completed',
  totalTransactions: 2,
  anomaliesCount: 0,
  recoverableAmount: 0,
  summary: '',
  bank: 'Banco Prueba',
  anomalies: [],
}

function getFileInput(): HTMLInputElement {
  return document.getElementById('analysis-file') as HTMLInputElement
}

function selectFile(file: File) {
  fireEvent.change(getFileInput(), { target: { files: [file] } })
}

function validPdf(name = 'cartola.pdf'): File {
  return new File(['%PDF-1.7\n1 0 obj\n<<>>\nendobj\n'], name, { type: 'application/pdf' })
}

const originalFetch = global.fetch
let fetchSpy: jest.Mock

beforeEach(() => {
  jest.clearAllMocks()
  creditsRow = { total: 1, used: 0 }
  mockFrom.mockImplementation((table: string) => {
    if (table === 'credits') {
      return {
        select: () => ({
          single: async () => ({ data: creditsRow, error: creditsRow ? null : { code: 'PGRST116' } }),
        }),
      }
    }
    throw new Error(`Tabla inesperada en test: ${table}`)
  })
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
  storage.uploadFileToStorage.mockResolvedValue(UPLOAD)
  storage.createAnalysisRecord.mockResolvedValue('analysis-1')
  storage.deleteAnalysisRecord.mockResolvedValue(undefined)
  storage.markAnalysisFailed.mockResolvedValue(undefined)
  analysisApi.runAnalysis.mockImplementation(
    async (_id: string, _encryption: unknown, _signal: unknown, onQueued?: () => void) => {
      onQueued?.()
      return OK_RESULT
    }
  )
  fetchSpy = jest.fn().mockImplementation(() => {
    throw new Error('fetch no debe llamarse')
  })
  global.fetch = fetchSpy as unknown as typeof fetch
})

afterEach(() => {
  global.fetch = originalFetch
})

describe('pantalla /analisis — validación de archivo antes de subir', () => {
  it('muestra ayuda de formatos y tamaño reales siempre visible', async () => {
    render(<AnalisisPage />)
    expect(
      await screen.findByText(/Formatos aceptados: PDF, CSV o Excel \(\.xlsx\) · Máximo 10 MB/)
    ).toBeInTheDocument()
    expect(getFileInput()).toHaveAttribute('accept', '.pdf,.csv,.xlsx')
  })

  it('rechaza un .txt inline con role=alert, aria-invalid y aria-describedby, sin subir ni crear filas ni llamar al motor', async () => {
    render(<AnalisisPage />)
    await waitFor(() => expect(mockFrom).toHaveBeenCalledWith('credits'))

    selectFile(new File(['hola'], 'notas.txt', { type: 'text/plain' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveAttribute('id', 'analysis-file-error')
    expect(alert).toHaveTextContent('.txt')
    expect(alert).toHaveTextContent('PDF (.pdf), CSV (.csv) o Excel (.xlsx)')

    const input = getFileInput()
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAttribute('aria-describedby', 'analysis-file-help analysis-file-error')

    expect(storage.uploadFileToStorage).not.toHaveBeenCalled()
    expect(storage.createAnalysisRecord).not.toHaveBeenCalled()
    expect(analysisApi.runAnalysis).not.toHaveBeenCalled()
    expect(trackEvent).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockFrom.mock.calls.map((call) => call[0])).toEqual(['credits'])
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('rechaza archivo vacío y archivo sobre 10 MB sin tocar Storage, analyses ni /v1/analyze', async () => {
    render(<AnalisisPage />)
    await waitFor(() => expect(mockFrom).toHaveBeenCalledWith('credits'))

    selectFile(new File([], 'cartola.pdf', { type: 'application/pdf' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('vacío')
    expect(storage.uploadFileToStorage).not.toHaveBeenCalled()

    selectFile(new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'cartola.pdf', { type: 'application/pdf' }))
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('máximo permitido es 10 MB')
    )
    expect(storage.uploadFileToStorage).not.toHaveBeenCalled()
    expect(storage.createAnalysisRecord).not.toHaveBeenCalled()
    expect(analysisApi.runAnalysis).not.toHaveBeenCalled()
    expect(trackEvent).not.toHaveBeenCalled()
  })

  it('rechaza un MIME contradictorio (image/png en .pdf) antes de subir', async () => {
    render(<AnalisisPage />)
    await waitFor(() => expect(mockFrom).toHaveBeenCalledWith('credits'))

    selectFile(new File(['%PDF-1.7'], 'cartola.pdf', { type: 'image/png' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('image/png')
    expect(alert).toHaveTextContent('PDF (.pdf), CSV (.csv) o Excel (.xlsx)')
    expect(storage.uploadFileToStorage).not.toHaveBeenCalled()
    expect(analysisApi.runAnalysis).not.toHaveBeenCalled()
  })

  it('al seleccionar un archivo válido nuevo se limpia el error previo y el análisis se ejecuta', async () => {
    render(<AnalisisPage />)
    await waitFor(() => expect(mockFrom).toHaveBeenCalledWith('credits'))

    selectFile(new File(['hola'], 'notas.txt', { type: 'text/plain' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(getFileInput()).toHaveAttribute('aria-invalid', 'true')

    selectFile(validPdf('cartola.pdf'))

    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(getFileInput()).not.toHaveAttribute('aria-invalid')
    expect(getFileInput()).toHaveAttribute('aria-describedby', 'analysis-file-help')
    expect(await screen.findByText('cartola.pdf')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Analizar ahora \(usa 1 crédito\)/i }))

    await waitFor(() => expect(analysisApi.runAnalysis).toHaveBeenCalledTimes(1))
    expect(storage.uploadFileToStorage).toHaveBeenCalledTimes(1)
    expect(storage.createAnalysisRecord).toHaveBeenCalledTimes(1)
    expect(storage.createAnalysisRecord.mock.calls[0][2]).toBe('application/pdf')
    expect(trackEvent).toHaveBeenCalledWith('upload', {
      analysis_id: 'analysis-1',
      format: 'pdf',
      plan: 'credits',
    })
    expect(trackEvent).toHaveBeenCalledWith('analysis_started', {
      analysis_id: 'analysis-1',
      format: 'pdf',
      plan: 'credits',
    })
    expect(await screen.findByRole('heading', { name: /Resultado de tu cartola/i })).toBeInTheDocument()
  })

  it('un error crudo del servicio nunca se muestra tal cual en pantalla', async () => {
    analysisApi.runAnalysis.mockRejectedValue(
      new Error('<html><body>SQL: SELECT * FROM analyses at /srv/app/dist/index.js:9:1</body></html>')
    )
    render(<AnalisisPage />)
    await waitFor(() => expect(mockFrom).toHaveBeenCalledWith('credits'))

    selectFile(validPdf())
    await screen.findByText('cartola.pdf')
    fireEvent.click(screen.getByRole('button', { name: /Analizar ahora \(usa 1 crédito\)/i }))

    const heading = await screen.findByRole('heading', { name: /No pudimos completar el análisis/i })
    expect(heading).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('SELECT')
    expect(document.body.textContent).not.toContain('<html>')
    expect(document.body.textContent).not.toContain('/srv/app')
    expect(document.body.textContent).toMatch(/No pudimos completar el análisis/i)
  })
})

describe('pantalla /analisis — "Ver análisis de ejemplo"', () => {
  it('es visible con 0 créditos y no se bloquea por saldo', async () => {
    creditsRow = { total: 0, used: 0 }
    render(<AnalisisPage />)
    expect(await screen.findByText('Sin créditos disponibles')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Ver análisis de ejemplo/i })).toBeEnabled()
  })

  it('muestra banner y hallazgos sintéticos sin llamar al motor, sin insertar filas ni eventos y sin consumir créditos', async () => {
    creditsRow = { total: 0, used: 0 }
    render(<AnalisisPage />)
    await screen.findByText('Sin créditos disponibles')
    expect(mockFrom.mock.calls.map((call) => call[0])).toEqual(['credits'])

    fireEvent.click(screen.getByRole('button', { name: /Ver análisis de ejemplo/i }))

    expect(
      await screen.findByRole('heading', { level: 1, name: SAMPLE_ANALYSIS_TITLE })
    ).toBeInTheDocument()
    expect(screen.getByText(SAMPLE_ANALYSIS_DISCLAIMER)).toBeInTheDocument()
    expect(screen.getByText('Comisión de crédito cobrada dos veces')).toBeInTheDocument()
    expect(screen.getByText('Interés cobrado en cuotas sin interés')).toBeInTheDocument()
    expect(screen.getByText('Cargo duplicado en Comercio Prueba SpA')).toBeInTheDocument()
    expect(screen.getAllByText(/\$96\.000/).length).toBeGreaterThan(0)

    // Señal solo PostHog; nada de trackEvent ni Supabase.
    expect(capturePostHogEvent).toHaveBeenCalledWith('demo_analysis_viewed', { is_demo: true })
    expect(trackEvent).not.toHaveBeenCalled()
    expect(mockFrom.mock.calls.map((call) => call[0])).toEqual(['credits'])
    expect(mockRpc).not.toHaveBeenCalled()
    expect(storage.uploadFileToStorage).not.toHaveBeenCalled()
    expect(storage.createAnalysisRecord).not.toHaveBeenCalled()
    expect(analysisApi.runAnalysis).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('el CTA "Subir mi cartola" vuelve al estado real de subida y limpia el modo demo', async () => {
    render(<AnalisisPage />)
    await waitFor(() => expect(mockFrom).toHaveBeenCalledWith('credits'))

    fireEvent.click(screen.getByRole('button', { name: /Ver análisis de ejemplo/i }))
    await screen.findByRole('heading', { level: 1, name: SAMPLE_ANALYSIS_TITLE })

    fireEvent.click(screen.getAllByRole('button', { name: /Subir mi cartola/i })[0])

    expect(
      await screen.findByRole('heading', { level: 1, name: /Auditar una cartola/i })
    ).toBeInTheDocument()
    expect(screen.queryByText(SAMPLE_ANALYSIS_TITLE)).not.toBeInTheDocument()
    expect(getFileInput()).toBeInTheDocument()
  })
})
