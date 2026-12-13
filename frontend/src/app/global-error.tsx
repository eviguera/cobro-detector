'use client'

import { ErrorTracker } from '@/components/analytics/error-tracker'

/**
 * Error boundary de último recurso: solo se renderiza si falla el root layout.
 * Debe incluir `<html>` y `<body>` propios (convención de Next.js).
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <html lang="es-CL">
      <body style={{ fontFamily: 'system-ui, sans-serif', margin: 0 }}>
        <ErrorTracker error={error} scope="global" />
        <main
          role="alert"
          style={{
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            background: '#f6f4ee',
            color: '#0c1018',
          }}
        >
          <div style={{ maxWidth: 420, textAlign: 'center' }}>
            <h1 style={{ fontSize: 20, margin: 0 }}>Algo salió mal</h1>
            <p style={{ fontSize: 14, lineHeight: 1.6, color: '#4b5563' }}>
              La aplicación tuvo un error inesperado. Recarga la página o intenta de nuevo.
            </p>
            <button
              type="button"
              onClick={reset}
              style={{
                marginTop: 16,
                padding: '10px 20px',
                borderRadius: 12,
                border: 'none',
                background: '#1d4ed8',
                color: '#fff',
                fontSize: 14,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Intentar de nuevo
            </button>
            {error.digest && (
              <p style={{ marginTop: 16, fontSize: 12, color: '#6b7280' }}>
                ID del error: {error.digest}
              </p>
            )}
          </div>
        </main>
      </body>
    </html>
  )
}
