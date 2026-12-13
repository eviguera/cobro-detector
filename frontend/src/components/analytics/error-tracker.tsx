'use client'

import { useEffect } from 'react'
import { capturePostHogEvent } from '@/lib/posthog'

interface ErrorTrackerProps {
  error: Error & { digest?: string }
  /** Dónde ocurrió (dashboard, root, global) para filtrar en analytics. */
  scope: string
}

/**
 * Reporta errores de render a PostHog y Sentry.
 *
 * Sentry se importa dinámicamente para no cargar el SDK en usuarios sin DSN;
 * con `SENTRY_DSN` configurado, Sentry ya está inicializado por
 * `sentry.client.config.ts` y `captureException` sale por esa vía.
 */
export function ErrorTracker({ error, scope }: ErrorTrackerProps) {
  useEffect(() => {
    capturePostHogEvent('error', {
      scope,
      message: error.message,
      digest: error.digest,
    })

    void import('@sentry/nextjs')
      .then((Sentry) => Sentry.captureException(error, { tags: { scope } }))
      .catch(() => {
        // Best-effort: sin Sentry configurado no hay nada que reportar.
      })
  }, [error, scope])

  return null
}
