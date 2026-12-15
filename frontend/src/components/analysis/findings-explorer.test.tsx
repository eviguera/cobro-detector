import '@testing-library/jest-dom'
import { render, screen, fireEvent } from '@testing-library/react'
import { ReportSelectionProvider } from './report-selection'
import { FindingsExplorer } from './findings-explorer'
import { findingKey } from '@/lib/finding-key'
import type { Finding } from '@/lib/analysis-insights'

const findings: Finding[] = [
  {
    type: 'duplicate_commission',
    severity: 'high',
    title: 'Comisión duplicada',
    description: 'Se cobró dos veces',
    detail: null,
    amount: 1000,
    transactionRefs: ['tx1'],
    confidence: 90,
  },
  {
    type: 'unknown_charge',
    severity: 'low',
    title: 'Cargo desconocido',
    description: 'Cargo sin justificar',
    detail: 'detalle',
    amount: 500,
    transactionRefs: [],
    confidence: 60,
  },
]

const keys = findings.map(findingKey)

describe('FindingsExplorer', () => {
  it('muestra el número de hallazgos mockeados', () => {
    render(
      <ReportSelectionProvider analysisId="a1" keys={keys}>
        <FindingsExplorer findings={findings} groups={[]} />
      </ReportSelectionProvider>
    )
    expect(screen.getByText(/2 hallazgo/i)).toBeInTheDocument()
  })

  it('muestra los títulos de los hallazgos', () => {
    render(
      <ReportSelectionProvider analysisId="a1" keys={keys}>
        <FindingsExplorer findings={findings} groups={[]} />
      </ReportSelectionProvider>
    )
    expect(screen.getAllByText('Comisión duplicada').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Cargo desconocido').length).toBeGreaterThan(0)
  })

  it('filtra por búsqueda', () => {
    render(
      <ReportSelectionProvider analysisId="a1" keys={keys}>
        <FindingsExplorer findings={findings} groups={[]} />
      </ReportSelectionProvider>
    )
    const search = screen.getByPlaceholderText(/buscar cobro/i)
    fireEvent.change(search, { target: { value: 'desconocido' } })
    expect(screen.getByText('Cargo desconocido')).toBeInTheDocument()
    expect(screen.queryByText('Comisión duplicada')).not.toBeInTheDocument()
  })

  it('muestra mensaje de vacío cuando no hay hallazgos', () => {
    render(
      <ReportSelectionProvider analysisId="a1" keys={[]}>
        <FindingsExplorer findings={[]} groups={[]} />
      </ReportSelectionProvider>
    )
    expect(screen.getByText(/0 hallazgo/i)).toBeInTheDocument()
  })
})
