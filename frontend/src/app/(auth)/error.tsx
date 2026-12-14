'use client'

import { AlertTriangle, RefreshCw, ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { ErrorTracker } from '@/components/analytics/error-tracker'

/**
 * Error boundary del grupo (auth): cubre login y callback de auth.
 * Sigue el patrón de (dashboard)/error.tsx (mismo estilo y tokens).
 */
export default function AuthError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div
      className="flex min-h-screen items-center justify-center bg-background px-4"
      role="alert"
      aria-live="assertive"
    >
      <ErrorTracker error={error} scope="auth" />
      <div className="w-full max-w-md text-center">
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-danger-50 text-danger-600 dark:bg-danger-500/15 dark:text-danger-500">
          <AlertTriangle className="h-6 w-6" aria-hidden="true" />
        </div>
        <h1 className="text-lg font-semibold tracking-tight">No pudimos cargar el acceso</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          Ocurrió un error inesperado en esta pantalla. Puedes intentar de nuevo o volver al inicio.
        </p>
        <div className="mt-6 flex flex-col justify-center gap-2 sm:flex-row">
          <button
            type="button"
            onClick={reset}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Intentar de nuevo
          </button>
          <Link
            href="/"
            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-border bg-card px-5 text-sm font-semibold text-foreground transition-colors hover:bg-muted"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Volver al inicio
          </Link>
        </div>
        {error.digest && (
          <p className="mt-4 font-mono text-2xs text-muted-foreground">ID del error: {error.digest}</p>
        )}
      </div>
    </div>
  )
}
