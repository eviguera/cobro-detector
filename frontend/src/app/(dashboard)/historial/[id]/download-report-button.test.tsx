import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

jest.mock('@/lib/product-events', () => ({
  trackEvent: jest.fn(),
}))

jest.mock('@/lib/document-generator', () => ({
  generatePDFDocument: jest.fn(),
  generateWordDocument: jest.fn(),
}))

jest.mock('sonner', () => ({
  toast: { error: jest.fn(), success: jest.fn() },
}))

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { trackEvent } = require('@/lib/product-events')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { generatePDFDocument } = require('@/lib/document-generator')

import DownloadReportButton from './download-report-button'
import { ReportSelectionProvider } from '@/components/analysis/report-selection'
import type { Analysis, DetectedAnomaly, ParsedTransaction } from '@/domain'

const ANALYSIS_ID = '123e4567-e89b-12d3-a456-426614174000'

const analysis = {
  id: ANALYSIS_ID,
  user_id: 'user-1',
  file_name: 'cartola-privada-ana-perez.pdf',
  file_type: 'application/pdf',
  file_url: null,
  bank: 'Santander',
  period_start: null,
  period_end: null,
  total_transactions: 10,
  anomalies_count: 1,
  recoverable_amount: 15000,
  status: 'completed',
  raw_data: null,
  anomalies: null,
  ai_summary: null,
  company_id: null,
  created_at: '2026-12-01T12:00:00.000Z',
  updated_at: '2026-12-01T12:00:00.000Z',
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
]

const transactions: ParsedTransaction[] = []

function renderButton() {
  return render(
    <ReportSelectionProvider analysisId={ANALYSIS_ID} keys={['duplicate_commission|Comisión duplicada|15000|tx-1']}>
      <DownloadReportButton analysis={analysis} anomalies={anomalies} transactions={transactions} />
    </ReportSelectionProvider>
  )
}

describe('DownloadReportButton — eventos de reporte/carta', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    window.localStorage.clear()
    generatePDFDocument.mockResolvedValue(new Uint8Array([1, 2, 3]))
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

  it('emite report_downloaded y claim_letter_generated solo tras generar la carta', async () => {
    renderButton()

    fireEvent.click(screen.getByRole('button', { name: /descargar carta/i }))

    await waitFor(() => {
      expect(trackEvent).toHaveBeenCalledTimes(2)
    })
    expect(generatePDFDocument).toHaveBeenCalledTimes(1)
    expect(trackEvent).toHaveBeenNthCalledWith(1, 'report_downloaded', {
      analysis_id: ANALYSIS_ID,
      format: 'pdf',
    })
    expect(trackEvent).toHaveBeenNthCalledWith(2, 'claim_letter_generated', {
      analysis_id: ANALYSIS_ID,
      format: 'pdf',
      findings: 1,
    })

    // Nada de la fila emitida debe contener el nombre del archivo ni datos de la cartola.
    const emitted = JSON.stringify(trackEvent.mock.calls)
    expect(emitted).not.toMatch(/cartola-privada|Ana|Pérez/)
  })

  it('no emite eventos si la generación de la carta falla', async () => {
    generatePDFDocument.mockRejectedValue(new Error('pdf-lib error'))
    renderButton()

    fireEvent.click(screen.getByRole('button', { name: /descargar carta/i }))

    await waitFor(() => {
      expect(generatePDFDocument).toHaveBeenCalledTimes(1)
    })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /descargar carta/i })).toBeEnabled()
    })
    expect(trackEvent).not.toHaveBeenCalled()
  })
})
