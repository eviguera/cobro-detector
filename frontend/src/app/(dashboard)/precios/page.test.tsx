import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'

const mockServerGetUser = jest.fn()
const mockFrom = jest.fn()

jest.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mockServerGetUser },
    from: mockFrom,
  }),
}))

jest.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`)
  },
}))

jest.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { getUser: mockServerGetUser } }),
}))

import PreciosPage from './page'

describe('PreciosPage — mensaje claro al redirigir por NoCreditsError', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockServerGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    mockFrom.mockReturnValue({
      select: () => ({
        eq: () => ({ single: async () => ({ data: { total: 2, used: 2 }, error: null }) }),
      }),
    })
  })

  it('con ?motivo=sin-creditos muestra banner inline role="status" explicando que no se descontó crédito', async () => {
    render(await PreciosPage({ searchParams: Promise.resolve({ motivo: 'sin-creditos' }) }))
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent(/No tienes créditos disponibles para analizar/i)
    expect(status).toHaveTextContent(/no se inició y no se descontó crédito/i)
    expect(screen.getByRole('heading', { level: 1, name: /Elige tu plan/i })).toBeInTheDocument()
  })

  it('sin motivo en la URL no muestra el banner de sin créditos', async () => {
    render(await PreciosPage({ searchParams: Promise.resolve({}) }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('se puede invocar sin props (compatibilidad directa)', async () => {
    render(await PreciosPage())
    expect(screen.getByRole('heading', { level: 1, name: /Elige tu plan/i })).toBeInTheDocument()
  })
})
