import * as Sentry from '@sentry/nextjs'

/**
 * Hook de instrumentación de Next.js (requiere
 * `experimental.instrumentationHook` en next.config.js con Next 14).
 *
 * Carga la configuración de Sentry según el runtime. Los archivos de config
 * no inicializan nada si falta el DSN, así que esto es seguro en local/CI.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('../sentry.server.config')
  }

  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('../sentry.edge.config')
  }
}

/** Reporta errores de server components/handlers a Sentry (no-op sin DSN). */
export const onRequestError = Sentry.captureRequestError
