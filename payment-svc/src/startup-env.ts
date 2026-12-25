export type StartupEnvLogger = Pick<Console, 'error' | 'warn'>

export interface StartupEnvOptions {
  /** Inyectable en tests; por defecto termina el proceso real. */
  exit?: (code: number) => void
  logger?: StartupEnvLogger
}

/**
 * Valida las variables críticas al arrancar el servicio.
 *
 * En producción falla cerrado (exit 1) si falta algo indispensable para
 * operar: Supabase, CORS o el secreto del webhook de MercadoPago. Sin
 * MERCADOPAGO_WEBHOOK_SECRET el servicio arrancaría igual, pero todo webhook
 * respondería 5xx (fail-closed en runtime): es preferible fallar al arrancar
 * y detectar la configuración incompleta en el deploy, no en el primer pago.
 */
export function validateStartupEnv(
  env: NodeJS.ProcessEnv = process.env,
  options: StartupEnvOptions = {},
): void {
  const exit = options.exit ?? ((code: number) => process.exit(code))
  const logger = options.logger ?? console
  const isProd = env.NODE_ENV === 'production'
  const missing: string[] = []
  if (!env.SUPABASE_URL) missing.push('SUPABASE_URL')
  if (!env.SUPABASE_SERVICE_ROLE_KEY) missing.push('SUPABASE_SERVICE_ROLE_KEY')

  if (isProd && missing.length > 0) {
    logger.error(`[payment-svc] Faltan variables críticas en producción: ${missing.join(', ')}`)
    exit(1)
    return
  }
  if (!isProd && missing.length > 0) {
    logger.warn(`[payment-svc] Variables no configuradas (modo dev): ${missing.join(', ')}`)
  }
  if (isProd && !(env.CORS_ORIGINS || '').trim()) {
    logger.error('[payment-svc] CORS_ORIGINS es requerido en producción')
    exit(1)
    return
  }
  if (isProd && !(env.MERCADOPAGO_WEBHOOK_SECRET || '').trim()) {
    logger.error('[payment-svc] MERCADOPAGO_WEBHOOK_SECRET es requerido en producción')
    exit(1)
    return
  }
  if (isProd && !env.SENTRY_DSN) {
    logger.warn('[payment-svc] SENTRY_DSN no configurado en producción: sin monitoreo de errores')
  }
}
