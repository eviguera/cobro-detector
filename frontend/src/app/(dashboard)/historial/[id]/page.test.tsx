import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Analysis, DetectedAnomaly } from '@/domain'

const mockServerGetUser = jest.fn()
const mockRpc = jest.fn()
const mockServerFrom = jest.fn()
const mockTrackEvent = jest.fn()
const mockPush = jest.fn()
const mockRefresh = jest.fn()
const mockCreateUnlockPayment = jest.fn()
const mockRerunAnalysis = jest.fn()

jest.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mockServerGetUser },
    rpc: mockRpc,
    from: mockServerFrom,
  }),
}))

jest.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { getUser: mockServerGetUser } }),
}))

jest.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`)
  },
  notFound: () => {
    throw new Error('notFound')
  },
  useRouter: () => ({ push: mockPush, refresh: mockRefresh, replace: mockPush }),
  usePathname: () => '/historial/123e4567-e89b-12d3-a456-426614174000',
}))

jest.mock('@/lib/product-events', () => ({
  trackEvent: (...args: unknown[]) => mockTrackEvent(...args),
}))

jest.mock('@/lib/document-generator', () => ({
  generatePDFDocument: jest.fn().mockResolvedValue(new Uint8Array([1, 2, 3])),
  generateWordDocument: jest.fn().mockResolvedValue(new Uint8Array([4, 5, 6])),
}))

jest.mock('@/infrastructure/http/payment-api', () => ({
  createUnlockPayment: (...args: unknown[]) => mockCreateUnlockPayment(...args),
}))

jest.mock('@/infrastructure/http/analysis-api', () => ({
  rerunAnalysis: (...args: unknown[]) => mockRerunAnalysis(...args),
}))

jest.mock('sonner', () => {
  const toast = Object.assign(jest.fn(), { error: jest.fn(), success: jest.fn() })
  return { toast }
})

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
global.ResizeObserver = ResizeObserverMock as unknown as typeof ResizeObserver

import AnalysisDetailPage from './page'

const ANALYSIS_ID = '123e4567-e89b-12d3-a456-426614174000'

const sampleAnomalies = [
  {
    type: 'duplicate_commission',
    severity: 'high',
    title: 'Comisión de crédito cobrada dos veces',
    description: 'Cobro repetido en el período',
    recoverableAmount: 60000,
    transactionRefs: ['tx-1'],
    confidence: 90,
  },
  {
    type: 'installment_error',
    severity: 'medium',
    title: 'Interés cobrado en cuota sin interés',
    description: 'Cuota con interés no pactado',
    recoverableAmount: 53500,
    transactionRefs: ['tx-2'],
    confidence: 80,
  },
] as unknown as DetectedAnomaly[]

function makeAnalysis(overrides: Record<string, unknown> = {}): Analysis {
  return {
    id: ANALYSIS_ID,
    user_id: 'user-1',
    file_name: 'cartola-diciembre.pdf',
    file_type: 'application/pdf',
    file_url: null,
    bank: 'BCI',
    period_start: null,
    period_end: null,
    total_transactions: 80,
    anomalies_count: sampleAnomalies.length,
    recoverable_amount: 113500,
    status: 'completed',
    raw_data: [],
    anomalies: sampleAnomalies,
    ai_summary: 'Resumen ejecutivo: dos cobros reclamables por $113.500 con evidencia clara.',
    company_id: null,
    created_at: '2026-12-20T12:00:00.000Z',
    updated_at: '2026-12-20T12:00:00.000Z',
    ...overrides,
  } as unknown as Analysis
}

async function renderPage(analysis: Analysis | null) {
  mockRpc.mockResolvedValue({ data: analysis })
  const element = await AnalysisDetailPage({ params: Promise.resolve({ id: ANALYSIS_ID }) })
  return render(element)
}

describe('AnalysisDetailPage — jerarquía ejecutiva, CTAs, paywall y condición de report_viewed', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    window.localStorage.clear()
    window.sessionStorage.clear()
    mockServerGetUser.mockResolvedValue({
      data: { user: { id: 'user-1', email: 'ana@example.com', user_metadata: { full_name: 'Ana' } } },
    })
    mockServerFrom.mockReturnValue({
      select: () => ({
        eq: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
        }),
      }),
    })
    Object.defineProperty(window.URL, 'createObjectURL', { writable: true, value: jest.fn(() => 'blob:x') })
    Object.defineProperty(window.URL, 'revokeObjectURL', { writable: true, value: jest.fn() })
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('reporte desbloqueado: resumen ejecutivo y CTA antes de las pestañas y report_viewed emitido', async () => {
    await renderPage(makeAnalysis())

    expect(screen.getByRole('heading', { name: 'cartola-diciembre.pdf' })).toBeInTheDocument()
    expect(screen.getAllByText('Prioridad alta').length).toBeGreaterThan(0)
    expect(screen.getByText('Diagnóstico')).toBeInTheDocument()
    expect(screen.getByText(/Resumen ejecutivo: dos cobros reclamables/)).toBeInTheDocument()
    expect(screen.getAllByText('Monto recuperable').length).toBeGreaterThan(0)
    expect(screen.getByText('$113.500')).toBeInTheDocument()

    // Orden visual/DOM: el CTA de descarga principal precede a la barra de tabs.
    const downloadCta = screen.getByRole('button', { name: /Descargar carta \(2\)/i })
    const tablist = screen.getByRole('tablist')
    expect(downloadCta.compareDocumentPosition(tablist) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    expect(screen.getByRole('tab', { name: /Hallazgos/i })).toBeInTheDocument()
    await waitFor(() => {
      expect(mockTrackEvent).toHaveBeenCalledTimes(1)
    })
    expect(mockTrackEvent).toHaveBeenCalledWith('report_viewed', { analysis_id: ANALYSIS_ID })
  })

  it('paywall (awaiting_payment con monto > 0): NO monta report_viewed, CTA de desbloqueo claro sin dark patterns y error inline', async () => {
    await renderPage(makeAnalysis({ status: 'awaiting_payment', anomalies: null, raw_data: null, ai_summary: null }))

    expect(screen.getByRole('heading', { name: /Reporte listo para desbloquear/i })).toBeInTheDocument()
    expect(screen.getByText('Pago único de $22.700 por este reporte a través de MercadoPago. Sin suscripción ni débitos automáticos.')).toBeInTheDocument()
    expect(screen.getByText('20% a pagar')).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
    expect(mockTrackEvent).not.toHaveBeenCalled()

    mockCreateUnlockPayment.mockRejectedValue(new Error('payment-svc down'))
    fireEvent.click(screen.getByRole('button', { name: /Pagar \$22\.700 con MercadoPago/i }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/Error de conexión/i)
    expect(mockPush).not.toHaveBeenCalled()
    expect(mockTrackEvent).not.toHaveBeenCalledWith('report_viewed', expect.anything())
  })

  it('awaiting_payment con recuperable <= 0 (no hay monto que cobrar): cuenta como desbloqueado y emite report_viewed', async () => {
    await renderPage(makeAnalysis({ status: 'awaiting_payment', recoverable_amount: 0, anomalies: [], anomalies_count: 0 }))
    await waitFor(() => {
      expect(mockTrackEvent).toHaveBeenCalledWith('report_viewed', { analysis_id: ANALYSIS_ID })
    })
  })

  it('procesando (pending y processing): muestra etapas reales con role="status" y no emite report_viewed', async () => {
    for (const status of ['pending', 'processing']) {
      window.sessionStorage.clear()
      mockTrackEvent.mockClear()
      const { unmount } = await renderPage(makeAnalysis({ status }))
      expect(screen.getByRole('heading', { name: 'Análisis en proceso' })).toBeInTheDocument()
      expect(screen.getAllByRole('status').length).toBeGreaterThan(0)
      expect(screen.getByText(/Esta página se actualiza sola/i)).toBeInTheDocument()
      expect(mockTrackEvent).not.toHaveBeenCalled()
      unmount()
    }
  })

  it('estado error: RetryAnalysisButton visible y con error inline role="alert" sin redirigir fuera del contexto', async () => {
    await renderPage(makeAnalysis({ status: 'error', file_deleted_at: null, anomalies: null, raw_data: null }))

    expect(screen.getByRole('heading', { name: 'El análisis no se completó' })).toBeInTheDocument()
    const retryButton = screen.getByRole('button', { name: /Reintentar/i })
    expect(retryButton).toBeVisible()

    mockRerunAnalysis.mockRejectedValue(new Error('boom'))
    fireEvent.click(retryButton)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/No pudimos reencolar el análisis/i)
    expect(mockPush).not.toHaveBeenCalled()
    expect(mockTrackEvent).not.toHaveBeenCalled()
  })

  it('reporte sin hallazgos (desbloqueado, 0 anomalías): estado vacío claro y respaldo descargable sin botón roto', async () => {
    await renderPage(makeAnalysis({ anomalies: [], anomalies_count: 0, recoverable_amount: 0, ai_summary: null }))
    expect(screen.getAllByText('Sin hallazgos').length).toBeGreaterThan(0)
    expect(screen.getByText(/Guarda tu informe de revisión/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Descargar informe de revisión/i })).toBeEnabled()
    await waitFor(() => {
      expect(mockTrackEvent).toHaveBeenCalledWith('report_viewed', { analysis_id: ANALYSIS_ID })
    })
  })
})
