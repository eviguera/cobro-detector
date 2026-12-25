import '@testing-library/jest-dom'
import { StrictMode } from 'react'
import { render } from '@testing-library/react'

jest.mock('@/lib/product-events', () => ({
  trackEvent: jest.fn(),
}))

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { trackEvent } = require('@/lib/product-events')

import { ReportViewedTracker } from './report-viewed-tracker'

const ANALYSIS_ID = '123e4567-e89b-12d3-a456-426614174000'

describe('ReportViewedTracker', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    window.sessionStorage.clear()
  })

  it('emite report_viewed una sola vez aunque StrictMode invoque el efecto dos veces', () => {
    render(
      <StrictMode>
        <ReportViewedTracker analysisId={ANALYSIS_ID} />
      </StrictMode>
    )

    expect(trackEvent).toHaveBeenCalledTimes(1)
    expect(trackEvent).toHaveBeenCalledWith('report_viewed', { analysis_id: ANALYSIS_ID })
  })

  it('no duplica en re-renders del mismo análisis', () => {
    const { rerender } = render(<ReportViewedTracker analysisId={ANALYSIS_ID} />)
    rerender(<ReportViewedTracker analysisId={ANALYSIS_ID} />)
    rerender(<ReportViewedTracker analysisId={ANALYSIS_ID} />)

    expect(trackEvent).toHaveBeenCalledTimes(1)
  })

  it('no reemite si ya se registró en esta sesión de navegador (sessionStorage)', () => {
    window.sessionStorage.setItem(`cd_tracked_report_viewed_${ANALYSIS_ID}`, '1')

    render(<ReportViewedTracker analysisId={ANALYSIS_ID} />)

    expect(trackEvent).not.toHaveBeenCalled()
  })

  it('emite de nuevo para otro análisis', () => {
    const otherId = '223e4567-e89b-12d3-a456-426614174000'
    const { rerender } = render(<ReportViewedTracker analysisId={ANALYSIS_ID} />)
    rerender(<ReportViewedTracker analysisId={otherId} />)

    expect(trackEvent).toHaveBeenCalledTimes(2)
    expect(trackEvent).toHaveBeenLastCalledWith('report_viewed', { analysis_id: otherId })
  })
})
