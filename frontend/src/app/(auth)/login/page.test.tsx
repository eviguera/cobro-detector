import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const mockSignUp = jest.fn()

jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('mode=signup'),
}))

jest.mock('sonner', () => ({
  toast: { error: jest.fn(), success: jest.fn() },
}))

jest.mock('@/lib/supabase/client', () => ({
  createClient: jest.fn(() => ({
    auth: {
      signUp: mockSignUp,
      signInWithPassword: jest.fn(),
      resetPasswordForEmail: jest.fn(),
      updateUser: jest.fn(),
      resend: jest.fn(),
    },
  })),
}))

jest.mock('@/lib/product-events', () => ({
  trackEvent: jest.fn(),
}))

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { trackEvent } = require('@/lib/product-events')

import LoginPage from './page'

function fillRegisterForm() {
  fireEvent.change(screen.getByLabelText(/nombre completo/i), {
    target: { value: 'Ana Pérez' },
  })
  fireEvent.change(screen.getByLabelText(/^email$/i), {
    target: { value: 'ana@example.cl' },
  })
  fireEvent.change(screen.getByLabelText(/^contraseña$/i), {
    target: { value: 'secreta123' },
  })
  fireEvent.change(screen.getByLabelText(/confirmar contraseña/i), {
    target: { value: 'secreta123' },
  })
}

describe('LoginPage — evento signup', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('no emite signup si la validación del formulario falla', async () => {
    render(<LoginPage />)

    fireEvent.click(screen.getByRole('button', { name: 'Crear cuenta' }))
    await waitFor(() => {
      expect(screen.getByText('Revisa los campos marcados antes de continuar.')).toBeInTheDocument()
    })

    expect(mockSignUp).not.toHaveBeenCalled()
    expect(trackEvent).not.toHaveBeenCalled()
  })

  it('emite signup después de signUp exitoso con confirmación pendiente', async () => {
    mockSignUp.mockResolvedValue({
      data: { user: { id: 'u1' }, session: null },
      error: null,
    })
    render(<LoginPage />)

    fillRegisterForm()
    fireEvent.click(screen.getByRole('button', { name: 'Crear cuenta' }))

    await waitFor(() => {
      expect(trackEvent).toHaveBeenCalledWith('signup', {
        method: 'email',
        email_confirmation_pending: true,
      })
    })
    expect(mockSignUp).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'ana@example.cl' })
    )
    expect(await screen.findByText(/revisa tu correo/i)).toBeInTheDocument()
  })

  it('no emite signup si signUp devuelve error', async () => {
    mockSignUp.mockResolvedValue({
      data: { user: null, session: null },
      error: { message: 'rate limit exceeded' },
    })
    render(<LoginPage />)

    fillRegisterForm()
    fireEvent.click(screen.getByRole('button', { name: 'Crear cuenta' }))

    await waitFor(() => {
      expect(screen.getAllByRole('alert').length).toBeGreaterThan(0)
    })
    expect(trackEvent).not.toHaveBeenCalled()
  })
})
