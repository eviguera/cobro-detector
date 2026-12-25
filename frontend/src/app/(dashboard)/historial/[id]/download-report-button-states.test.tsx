import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

jest.mock('@/lib/product-events', () => ({ trackEvent: jest.fn() }))
jest.mock('@/lib/document-generator', () => ({
  generatePDFDocument: jest.fn(),
  generateWordDocument: jest.fn(),
}))
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }))

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { trackEvent } = require('@/lib/product-events')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { generatePDFDocument, generateWordDocument } = require('@/lib/document-generator')

import DownloadReportButton from './download-report-button'
import { ReportSelectionProvider, useReportSelection } from '@/components/analysis/report-selection'
import { anomalyKey } from '@/lib/finding-key'
import type { Analysis, DetectedAnomaly, ParsedTransaction } from '@/domain'

const ANALYSIS_ID = '123e4567-e89b-12d3-a456-426614174000'

const analysis = {
  id: ANALYSIS_ID,
  user_id: 'user-1',
  file_name: 'cartola.pdf',
  bank: 'Santander',
  total_transactions: 10,
  anomalies_count: 2,
  recoverable_amount: 30000,
  status: 'completed',
  created_at: '2026-12-01T12:00:00.000Z',
} as Analysis

const anomalies: DetectedAnomaly[] = [
  {
    type: 'duplicate_commission',
    severity: 'high',
    title: 'Comisión duplicada',
    description: 'Se cobró dos veces',
    recoverableAmount: 15000,
    transactionRefs: ['tx-1'],
  },
  {
    type: 'installment_error',
    severity: 'medium',
    title: 'Interés en cuota',
    description: 'Interés indebido',
    recoverableAmount: 15000,
    transactionRefs: ['tx-2'],
  },
]

const realKeys = anomalies.map(anomalyKey)

function SelectionControls() {
  const selection = useReportSelection()
  return (
    <button type="button" onClick={selection.selectNone}>
      Quitar todos de prueba
    </button>
  )
}

function renderButton(
  props?: Partial<Parameters<typeof DownloadReportButton>[0]>,
  allAnomalies = anomalies
) {
  return render(
    <ReportSelectionProvider analysisId={ANALYSIS_ID} keys={allAnomalies.map(anomalyKey)}>
      <SelectionControls />
      <DownloadReportButton
        analysis={analysis}
        anomalies={allAnomalies}
        transactions={[] as ParsedTransaction[]}
        {...props}
      />
    </ReportSelectionProvider>
  )
}

describe('DownloadReportButton — estados accesibles, CTA prominente y manejo inline de fallos', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    window.localStorage.clear()
    generatePDFDocument.mockResolvedValue(new Uint8Array([1, 2, 3]))
    generateWordDocument.mockResolvedValue(new Uint8Array([4, 5, 6]))
    Object.defineProperty(window.URL, 'createObjectURL', {
      writable: true,
      value: jest.fn(() => 'blob:mock'),
    })
    Object.defineProperty(window.URL, 'revokeObjectURL', {
      writable: true,
      value: jest.fn(),
    })
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('CTA visible con label y count, selector etiquetado y aria-busy durante la carga', async () => {
    let resolvePdf: (value: Uint8Array) => void = () => {}
    generatePDFDocument.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePdf = resolve
        })
    )
    renderButton({ size: 'lg', layout: 'stacked' })

    expect(screen.getByLabelText(/Formato del reporte/i)).toBeInTheDocument()
    const button = screen.getByRole('button', { name: /Descargar carta \(2\)/i })
    expect(button).toBeEnabled()

    fireEvent.click(button)
    await waitFor(() => expect(button).toHaveAttribute('aria-busy', 'true'))
    expect(screen.getByRole('status')).toHaveTextContent(/Generando tu documento/i)
    expect(screen.getByRole('button', { name: /Generando PDF/i })).toBeDisabled()

    resolvePdf(new Uint8Array([1, 2, 3]))
    await screen.findByText(/Descarga iniciada/i)
    expect(screen.getByRole('status')).toHaveTextContent(/reporte-cobros-123e4567\.pdf/i)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('generación fallida: muestra error inline persistente con role="alert", guía y reintento sin perder contexto', async () => {
    generatePDFDocument.mockRejectedValueOnce(new Error('boom'))
    renderButton()

    fireEvent.click(screen.getByRole('button', { name: /Descargar carta \(2\)/i }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/Error al generar el documento/i)
    expect(alert).toHaveTextContent(/prueba otro formato|Reintentar descarga/i)
    expect(trackEvent).not.toHaveBeenCalled()
    expect(screen.queryByText(/Descarga iniciada/i)).not.toBeInTheDocument()

    expect(screen.getByRole('button', { name: /Descargar carta \(2\)/i })).toBeEnabled()

    fireEvent.click(within(alert).getByRole('button', { name: /Reintentar descarga/i }))
    await screen.findByText(/Descarga iniciada/i)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(trackEvent).toHaveBeenCalledTimes(2)
  })

  it('cambiar de formato tras un error limpia el alert y genera DOCX con claimantName', async () => {
    generatePDFDocument.mockRejectedValueOnce(new Error('pdf fail'))
    renderButton({ claimantName: 'María Pérez' })

    fireEvent.click(screen.getByRole('button', { name: /Descargar carta \(2\)/i }))
    await screen.findByRole('alert')

    fireEvent.change(screen.getByLabelText(/Formato del reporte/i), { target: { value: 'docx' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Descargar carta \(2\)/i }))
    await screen.findByText(/Descarga iniciada/i)
    expect(generateWordDocument).toHaveBeenCalledWith(expect.objectContaining({ userName: 'María Pérez' }))
    expect(trackEvent).toHaveBeenCalledWith('report_downloaded', { analysis_id: ANALYSIS_ID, format: 'docx' })
  })

  it('cuando el usuario quita todos los hallazgos, explica el estado y permite recuperar selección con Incluir todos', () => {
    renderButton()

    fireEvent.click(screen.getByRole('button', { name: 'Quitar todos de prueba' }))

    expect(screen.getByRole('button', { name: /Descargar carta \(0\)/i })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent(/No seleccionaste hallazgos/i)

    fireEvent.click(screen.getByRole('button', { name: /Incluir todos los hallazgos/i }))
    expect(screen.getByRole('button', { name: /Descargar carta \(2\)/i })).toBeEnabled()
  })

  it('con 0 hallazgos en el análisis ofrece informe de revisión en HTML y no emite claim_letter_generated', async () => {
    renderButton({}, [])
    const button = screen.getByRole('button', { name: /Descargar informe de revisión/i })
    expect(button).toBeEnabled()
    expect(screen.queryByLabelText(/Formato del reporte/i)).not.toBeInTheDocument()

    fireEvent.click(button)
    await screen.findByText(/Descarga iniciada/i)
    expect(trackEvent).toHaveBeenCalledTimes(1)
    expect(trackEvent).toHaveBeenCalledWith('report_downloaded', { analysis_id: ANALYSIS_ID, format: 'html' })
  })

  it('IDs de selector únicos cuando hay dos instancias (evita duplicate-id en axe)', () => {
    render(
      <ReportSelectionProvider analysisId={ANALYSIS_ID} keys={realKeys}>
        <DownloadReportButton analysis={analysis} anomalies={anomalies} transactions={[]} />
        <DownloadReportButton analysis={analysis} anomalies={anomalies} transactions={[]} />
      </ReportSelectionProvider>
    )
    const selects = screen.getAllByLabelText(/Formato del reporte/i) as HTMLSelectElement[]
    expect(selects).toHaveLength(2)
    expect(selects[0].id).not.toBe(selects[1].id)
    expect(selects[0].id).not.toBe('')
  })
})
