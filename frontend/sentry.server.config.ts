import * as Sentry from '@sentry/nextjs'

/**
 * Sentry en el servidor de Next.js. Condicional a SENTRY_DSN (o al DSN
 * público): sin DSN no se inicializa y la app funciona igual.
 */
const dsn = process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN

if (dsn) {
  const parsedRate = Number.parseFloat(process.env.SENTRY_TRACES_SAMPLE_RATE ?? '')
  const tracesSampleRate = Number.isFinite(parsedRate) ? parsedRate : 0.1

  Sentry.init({
    dsn,
    environment: process.env.VERCEL_ENV || process.env.NODE_ENV,
    maxBreadcrumbs: 50,
    tracesSampleRate,
  })
}
