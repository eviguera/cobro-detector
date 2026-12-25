import { describe, it, expect, vi } from 'vitest'
import { validateStartupEnv } from './startup-env.js'

function prodEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'production',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    CORS_ORIGINS: 'https://cobrodetector.cl',
    MERCADOPAGO_WEBHOOK_SECRET: 'whsec_test',
    SENTRY_DSN: 'https://sentry.example/1',
    ...overrides,
  }
}

function run(env: NodeJS.ProcessEnv) {
  const exit = vi.fn()
  const logger = { error: vi.fn(), warn: vi.fn() }
  validateStartupEnv(env, { exit, logger })
  return { exit, logger }
}

describe('validateStartupEnv (payment-svc)', () => {
  it('producción con variables completas arranca sin exit ni logs', () => {
    const { exit, logger } = run(prodEnv())

    expect(exit).not.toHaveBeenCalled()
    expect(logger.error).not.toHaveBeenCalled()
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it.each([
    ['ausente', undefined],
    ['vacío', ''],
    ['solo espacios', '   '],
  ])('producción sin MERCADOPAGO_WEBHOOK_SECRET (%s) falla cerrado en el arranque', (_label, secret) => {
    const env = prodEnv()
    if (secret === undefined) delete env.MERCADOPAGO_WEBHOOK_SECRET
    else env.MERCADOPAGO_WEBHOOK_SECRET = secret

    const { exit, logger } = run(env)

    expect(exit).toHaveBeenCalledTimes(1)
    expect(exit).toHaveBeenCalledWith(1)
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('MERCADOPAGO_WEBHOOK_SECRET'))
  })

  it('dev sin MERCADOPAGO_WEBHOOK_SECRET no termina el proceso', () => {
    const env = prodEnv({
      NODE_ENV: 'development',
      SUPABASE_URL: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
      CORS_ORIGINS: '',
    })
    delete env.MERCADOPAGO_WEBHOOK_SECRET

    const { exit, logger } = run(env)

    expect(exit).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('SUPABASE_URL'))
  })

  it('producción sin SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY sigue fallando (regresión)', () => {
    const env = prodEnv({ SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' })

    const { exit, logger } = run(env)

    expect(exit).toHaveBeenCalledWith(1)
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('SUPABASE_URL'))
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('SUPABASE_SERVICE_ROLE_KEY'))
  })

  it('producción sin CORS_ORIGINS sigue fallando (regresión)', () => {
    const env = prodEnv({ CORS_ORIGINS: '   ' })

    const { exit, logger } = run(env)

    expect(exit).toHaveBeenCalledWith(1)
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('CORS_ORIGINS'))
  })

  it('producción sin SENTRY_DSN solo advierte y no bloquea el arranque', () => {
    const env = prodEnv()
    delete env.SENTRY_DSN

    const { exit, logger } = run(env)

    expect(exit).not.toHaveBeenCalled()
    expect(logger.error).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('SENTRY_DSN'))
  })
})
