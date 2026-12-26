import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

jest.mock('@/lib/product-events', () => ({ trackEvent: jest.fn() }))
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }))

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { trackEvent } = require('@/lib/product-events')

import ShareReportButton from './share-report-button'

describe('ShareReportButton — estados accesibles y fallback manual', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    Object.assign(navigator, {
      share: undefined,
      clipboard: { writeText: jest.fn().mockResolvedValue(undefined) },
    })
  })

  it('emite report_shared por clipboard solo tras copiar con éxito y muestra confirmación inline', async () => {
    render(<ShareReportButton analysisId="a-1" fileName="cartola.pdf" />)
    fireEvent.click(screen.getByRole('button', { name: /Compartir/i }))

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Enlace copiado al portapapeles/i)
    })
    expect(trackEvent).toHaveBeenCalledWith('report_shared', { analysis_id: 'a-1', method: 'clipboard' })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('muestra error inline con role="alert" y campo de enlace listo para copiar si falla el portapapeles', async () => {
    Object.assign(navigator, { clipboard: { writeText: jest.fn().mockRejectedValue(new Error('denied')) } })
    render(<ShareReportButton analysisId="a-1" fileName="cartola.pdf" />)

    fireEvent.click(screen.getByRole('button', { name: /Compartir/i }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/No pudimos copiar el enlace/i)
    expect(screen.getByRole('textbox', { name: /Enlace del reporte para copiar/i })).toHaveValue(window.location.href)
    expect(trackEvent).not.toHaveBeenCalled()
  })

  it('no reporta error cuando el usuario cancela el share nativo (AbortError)', async () => {
    const abort = new Error('cancelled')
    abort.name = 'AbortError'
    Object.assign(navigator, { share: jest.fn().mockRejectedValue(abort) })
    render(<ShareReportButton analysisId="a-1" fileName="cartola.pdf" />)

    fireEvent.click(screen.getByRole('button', { name: /Compartir/i }))
    await waitFor(() => expect(navigator.share).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(trackEvent).not.toHaveBeenCalled()
  })

  it('usa el enlace para compartir (botón con foco accesible visible)', () => {
    render(<ShareReportButton analysisId="a-1" fileName="cartola.pdf" />)
    const btn = screen.getByRole('button', { name: /Compartir/i })
    expect(btn.className).toContain('focus-visible:ring-2')
  })
})
