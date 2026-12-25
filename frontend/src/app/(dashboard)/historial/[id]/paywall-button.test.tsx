import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const mockGetUser = jest.fn()
const mockCreateUnlockPayment = jest.fn()

jest.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { getUser: mockGetUser } }),
}))

jest.mock('@/infrastructure/http/payment-api', () => ({
  createUnlockPayment: (...args: unknown[]) => mockCreateUnlockPayment(...args),
}))

jest.mock('sonner', () => ({
  toast: { error: jest.fn(), success: jest.fn() },
}))

import PaywallButton from './paywall-button'

describe('PaywallButton — CTA de desbloqueo y error inline accesible', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1', email: 'ana@example.com', user_metadata: {} } } })
  })

  it('muestra monto a pagar y estado de redirección accesible con aria-busy', async () => {
    let resolvePayment: (value: unknown) => void = () => {}
    mockCreateUnlockPayment.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePayment = resolve
        })
    )
    render(<PaywallButton analysisId="a-1" recoverableAmount={100000} />)

    const button = screen.getByRole('button', { name: /Pagar \$20\.000 con MercadoPago/i })
    expect(button).toBeEnabled()

    fireEvent.click(button)
    await waitFor(() => expect(button).toHaveAttribute('aria-busy', 'true'))
    expect(button).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent(/Redirigiendo|Estamos creando/i)

    resolvePayment({ init_point: '' })
    await waitFor(() => expect(button).toHaveAttribute('aria-busy', 'false'))
  })

  it.each([
    ['sin sesión', () => mockGetUser.mockResolvedValue({ data: { user: null } }), /iniciar sesión/i],
    [
      'link inválido/no confiable',
      () => mockCreateUnlockPayment.mockResolvedValue({ init_point: 'https://evil.example.com/pay' }),
      /enlace de pago/i,
    ],
    [
      'respuesta vacía sin enlace',
      () => mockCreateUnlockPayment.mockResolvedValue({ init_point: '' }),
      /No recibimos el enlace de pago/i,
    ],
    [
      'excepción de red',
      () => mockCreateUnlockPayment.mockRejectedValue(new Error('network down')),
      /Error de conexión/i,
    ],
  ])('muestra error inline con role="alert" y botón de reintento sin perder contexto (%s)', async (_label, setup, expected) => {
    setup()
    render(<PaywallButton analysisId="a-1" recoverableAmount={100000} fileName="cartola.pdf" />)

    fireEvent.click(screen.getByRole('button', { name: /Pagar \$20\.000 con MercadoPago/i }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(expected)
    expect(alert).toHaveTextContent(/No se (realizó|hizo) ningún cargo|ningún cargo/i)
    expect(screen.getByRole('button', { name: /Pagar \$20\.000 con MercadoPago/i })).toBeEnabled()

    // Reintentar desde el alert vuelve a invocar el flujo sin redirigir.
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1', email: 'ana@example.com' } } })
    mockCreateUnlockPayment.mockRejectedValueOnce(new Error('still down'))
    fireEvent.click(screen.getByRole('button', { name: /Reintentar pago/i }))
    await waitFor(() => expect(mockCreateUnlockPayment).toHaveBeenCalled())
  })

  it('limpia el error previo al reintentar y durante carga aria-describedby se retira', async () => {
    mockCreateUnlockPayment.mockRejectedValueOnce(new Error('fail'))
    render(<PaywallButton analysisId="a-1" recoverableAmount={50000} />)

    fireEvent.click(screen.getByRole('button', { name: /Pagar/i }))
    await screen.findByRole('alert')
    const mainButton = screen.getByRole('button', { name: /Pagar \$10\.000/i })
    expect(mainButton).toHaveAttribute('aria-describedby')

    mockCreateUnlockPayment.mockImplementation(
      () => new Promise(() => {}) // queda pendiente: verifica que el alert desaparece al reintentar
    )
    fireEvent.click(screen.getByRole('button', { name: /Reintentar pago/i }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(mainButton).not.toHaveAttribute('aria-describedby')
  })
})
