jest.mock('@/lib/supabase/client', () => ({
  createClient: jest.fn(),
}))

jest.mock('@/lib/posthog', () => ({
  capturePostHogEvent: jest.fn(),
}))

import { createClient } from '@/lib/supabase/client'
import { capturePostHogEvent } from '@/lib/posthog'
import { trackEvent } from './product-events'

const mockCreateClient = createClient as jest.Mock
const mockCapturePostHogEvent = capturePostHogEvent as jest.Mock

const USER_ID = '11111111-1111-1111-1111-111111111111'

function setupSupabase(options: {
  user?: { id: string } | null
  getUserError?: Error | null
  insertError?: { code?: string; message?: string } | null
  insertRejects?: Error | null
} = {}) {
  const insert = options.insertRejects
    ? jest.fn().mockRejectedValue(options.insertRejects)
    : jest.fn().mockResolvedValue({ error: options.insertError ?? null })
  const from = jest.fn().mockReturnValue({ insert })
  const getUser = options.getUserError
    ? jest.fn().mockRejectedValue(options.getUserError)
    : jest.fn().mockResolvedValue({
        data: { user: options.user === undefined ? { id: USER_ID } : options.user },
        error: null,
      })
  mockCreateClient.mockReturnValue({ auth: { getUser }, from })
  return { insert, from, getUser }
}

describe('trackEvent (helper de emisión en public.events)', () => {
  let warnSpy: jest.SpyInstance

  beforeEach(() => {
    jest.clearAllMocks()
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warnSpy.mockRestore()
  })

  it('inserta en la tabla events con exactamente user_id, event_type y metadata', async () => {
    const { insert, from } = setupSupabase()

    await trackEvent('report_downloaded', { analysis_id: 'a-1', format: 'pdf' })

    expect(from).toHaveBeenCalledWith('events')
    expect(insert).toHaveBeenCalledTimes(1)
    const row = insert.mock.calls[0][0]
    expect(row).toEqual({
      user_id: USER_ID,
      event_type: 'report_downloaded',
      metadata: { analysis_id: 'a-1', format: 'pdf' },
    })
    expect(Object.keys(row)).toEqual(['user_id', 'event_type', 'metadata'])
    expect(mockCapturePostHogEvent).toHaveBeenCalledWith('report_downloaded', {
      analysis_id: 'a-1',
      format: 'pdf',
    })
  })

  it('descarta PII y propiedades fuera del catálogo antes de insertar y de enviar a PostHog', async () => {
    const { insert } = setupSupabase()

    await trackEvent('report_downloaded', {
      analysis_id: 'a-1',
      format: 'docx',
      full_name: 'Ana Pérez',
      rut: '12.345.678-9',
      email: 'ana@example.cl',
      statement_text: 'detalle de cartola',
    } as never)

    expect(insert).toHaveBeenCalledWith({
      user_id: USER_ID,
      event_type: 'report_downloaded',
      metadata: { analysis_id: 'a-1', format: 'docx' },
    })
    expect(mockCapturePostHogEvent).toHaveBeenCalledWith('report_downloaded', {
      analysis_id: 'a-1',
      format: 'docx',
    })
  })

  it('no inserta si no hay sesión autenticada', async () => {
    const { insert, from } = setupSupabase({ user: null })

    await expect(
      trackEvent('report_viewed', { analysis_id: 'a-1' })
    ).resolves.toBeUndefined()

    expect(from).not.toHaveBeenCalled()
    expect(insert).not.toHaveBeenCalled()
  })

  it('no lanza si Supabase devuelve error de RLS en el insert y loguea solo evento+código sin PII', async () => {
    const { insert } = setupSupabase({
      insertError: { code: '42501', message: 'new row violates row-level security policy' },
    })

    await expect(
      trackEvent('upload', { analysis_id: 'a-1', format: 'pdf', plan: 'credits' })
    ).resolves.toBeUndefined()

    expect(insert).toHaveBeenCalledTimes(1)
    expect(warnSpy).toHaveBeenCalledWith('[funnel-events] no se pudo guardar el evento', {
      event: 'upload',
      code: '42501',
    })
    const logged = JSON.stringify(warnSpy.mock.calls)
    expect(logged).not.toMatch(/cartola|Ana|@|12\.345/)
  })

  it('no lanza si la red falla (getUser rechaza)', async () => {
    const { insert } = setupSupabase({ getUserError: new Error('network error') })

    await expect(
      trackEvent('analysis_started', { analysis_id: 'a-1', format: 'csv', plan: 'platino' })
    ).resolves.toBeUndefined()
    expect(insert).not.toHaveBeenCalled()
  })

  it('no lanza si el insert lanza o si createClient lanza', async () => {
    const first = setupSupabase({ insertRejects: new Error('fetch failed') })
    await expect(
      trackEvent('claim_marked', { analysis_id: 'a-1', status: 'sent' })
    ).resolves.toBeUndefined()
    expect(first.insert).toHaveBeenCalledTimes(1)

    mockCreateClient.mockImplementation(() => {
      throw new Error('no client')
    })
    await expect(
      trackEvent('signup', { method: 'email', email_confirmation_pending: false })
    ).resolves.toBeUndefined()
  })

  it('no lanza si PostHog falla y sigue intentando el insert en events', async () => {
    const { insert } = setupSupabase()
    mockCapturePostHogEvent.mockImplementationOnce(() => {
      throw new Error('posthog down')
    })

    await expect(
      trackEvent('report_viewed', { analysis_id: 'a-1' })
    ).resolves.toBeUndefined()
    expect(insert).toHaveBeenCalledTimes(1)
  })

  it('ignora eventos fuera del catálogo (incluidos los backend-only) sin escribir en events ni PostHog', async () => {
    const { insert, from } = setupSupabase()

    await trackEvent('analysis_completed' as never)
    await trackEvent('payment_succeeded' as never)
    await trackEvent('claim_status_changed' as never)

    expect(from).not.toHaveBeenCalled()
    expect(insert).not.toHaveBeenCalled()
    expect(mockCapturePostHogEvent).not.toHaveBeenCalled()
    expect(warnSpy).toHaveBeenCalledTimes(3)
  })
})
