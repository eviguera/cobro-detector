import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ClaimTracker } from './claim-tracker'

jest.mock('@/lib/supabase/client', () => ({
  createClient: jest.fn(),
}))

jest.mock('@/lib/product-events', () => ({
  trackEvent: jest.fn(),
}))

jest.mock('sonner', () => ({
  toast: { error: jest.fn(), success: jest.fn() },
}))

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createClient } = require('@/lib/supabase/client')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { trackEvent } = require('@/lib/product-events')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { toast } = require('sonner')

const VALID_ID = '123e4567-e89b-12d3-a456-426614174000'

describe('ClaimTracker', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('valida el estado zod y muestra toast de error cuando analysisId es inválido', async () => {
    const mockClient = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: { id: 'u1' } } }) },
      from: jest.fn(),
    }
    createClient.mockReturnValue(mockClient)

    render(<ClaimTracker analysisId="not-a-uuid" initial={null} />)
    fireEvent.click(screen.getByRole('button', { name: /marcar como enviada/i }))

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalled()
    })
    const msg = (toast.error as jest.Mock).mock.calls[0][0]
    expect(String(msg)).toMatch(/válido|análisis/i)
  })

  it('muestra toast de error cuando el upsert falla', async () => {
    const upsert = jest.fn().mockResolvedValue({ error: { message: 'db error' } })
    const mockClient = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: { id: 'u1' } } }) },
      from: jest.fn().mockReturnValue({ upsert }),
    }
    createClient.mockReturnValue(mockClient)

    render(<ClaimTracker analysisId={VALID_ID} initial={null} />)
    fireEvent.click(screen.getByRole('button', { name: /marcar como enviada/i }))

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('No pudimos guardar el seguimiento. Intenta de nuevo.')
    })
    expect(upsert).toHaveBeenCalled()
    expect(trackEvent).not.toHaveBeenCalled()
  })

  it('emite claim_marked con analysis_id y status tras guardar en claim_tracking', async () => {
    const upsert = jest.fn().mockResolvedValue({ error: null })
    const mockClient = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: { id: 'u1' } } }) },
      from: jest.fn().mockReturnValue({ upsert }),
    }
    createClient.mockReturnValue(mockClient)

    render(<ClaimTracker analysisId={VALID_ID} initial={null} />)
    fireEvent.click(screen.getByRole('button', { name: /marcar como enviada/i }))

    await waitFor(() => {
      expect(trackEvent).toHaveBeenCalledTimes(1)
    })
    expect(trackEvent).toHaveBeenCalledWith('claim_marked', {
      analysis_id: VALID_ID,
      status: 'sent',
    })
    expect(toast.success).toHaveBeenCalledWith('Seguimiento actualizado')
  })

  it('no emite claim_marked si el upsert devuelve error', async () => {
    const upsert = jest.fn().mockResolvedValue({ error: { message: 'rls denied' } })
    const mockClient = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: { id: 'u1' } } }) },
      from: jest.fn().mockReturnValue({ upsert }),
    }
    createClient.mockReturnValue(mockClient)

    render(<ClaimTracker analysisId={VALID_ID} initial={null} />)
    fireEvent.click(screen.getByRole('button', { name: /marcar como enviada/i }))

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalled()
    })
    expect(trackEvent).not.toHaveBeenCalled()
  })

  it('muestra los pasos del reclamo', () => {
    const mockClient = {
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: null } }) },
      from: jest.fn(),
    }
    createClient.mockReturnValue(mockClient)
    render(<ClaimTracker analysisId={VALID_ID} initial={null} />)
    expect(screen.getByText('Carta lista')).toBeInTheDocument()
    expect(screen.getByText('Enviada al banco')).toBeInTheDocument()
  })
})
