import * as Sentry from '@sentry/nextjs'

/**
 * Sentry en el navegador. Condicional a NEXT_PUBLIC_SENTRY_DSN: sin DSN no se
 * inicializa y la app funciona igual (el SDK queda como no-op).
 */
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN

if (dsn) {
  const parsedRate = Number.parseFloat(
    process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE ?? ''
  )
  const tracesSampleRate = Number.isFinite(parsedRate) ? parsedRate : 0.1

  Sentry.init({
    dsn,
    environment: process.env.NEXT_PUBLIC_VERCEL_ENV || process.env.NODE_ENV,
    // Datos financieros: no adjuntar PII por defecto.
    maxBreadcrumbs: 50,
    tracesSampleRate,
    // Desactivado hasta decidir retención de session replay en Sentry
    // (PostHog ya cubre replay con enmascarado de inputs).
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
  })
}
