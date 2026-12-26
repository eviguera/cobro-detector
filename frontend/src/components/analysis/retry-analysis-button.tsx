'use client'

import { useState, type MouseEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlertCircle, Loader2, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { ApiError } from '@/infrastructure/http/client'
import { rerunAnalysis } from '@/infrastructure/http/analysis-api'

interface Props {
  analysisId: string
  /**
   * true si el archivo cifrado sigue en Storage (`file_deleted_at` es null).
   * Cuando ya se borró no hay nada que reprocesar: se manda a subir la cartola
   * de nuevo en /analisis.
   */
  canRetryFromFile: boolean
  variant?: 'primary' | 'compact'
  className?: string
  /**
   * En la tarjeta de detalle: muestra el fallo de reintento inline con role="alert"
   * sin sacar al usuario de la página. En filas del historial se mantiene el toast.
   */
  inlineFeedback?: boolean
}

/**
 * Reintento de un análisis en `error`.
 *
 * El worker borra el archivo en los fallos de negocio (cartola ilegible), pero
 * lo conserva cuando el job murió por infraestructura o agotó reintentos. En
 * ese caso se puede reencolar el mismo registro sin volver a subir nada; si no,
 * el usuario sube la cartola desde /analisis.
 */
export function RetryAnalysisButton({
  analysisId,
  canRetryFromFile,
  variant = 'primary',
  className,
  inlineFeedback = false,
}: Props) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [errorKind, setErrorKind] = useState<'no_credits' | 'retry_failed' | null>(null)

  const compact = variant === 'compact'
  const base = compact
    ? 'inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-card px-2.5 text-[11px] font-semibold text-foreground transition-colors hover:bg-secondary'
    : 'inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition-all hover:-translate-y-px hover:shadow-md'

  const icon = compact ? 'h-3.5 w-3.5' : 'h-4 w-4'

  // Sin archivo guardado, "reintentar" es volver a subir la cartola.
  if (!canRetryFromFile) {
    return (
      <Link
        href="/analisis"
        className={cn(base, className)}
        onClick={(event) => event.stopPropagation()}
        aria-label="Reintentar el análisis subiendo la cartola de nuevo"
      >
        <RotateCcw className={icon} aria-hidden="true" />
        Reintentar
      </Link>
    )
  }

  const handleRetry = async (event: MouseEvent<HTMLButtonElement>) => {
    // La fila del historial es un Link que cubre todo el ancho: el clic del
    // botón no debe navegar al detalle antes de reencolar.
    event.preventDefault()
    event.stopPropagation()
    if (loading) return

    setLoading(true)
    setErrorKind(null)
    try {
      await rerunAnalysis(analysisId)
      toast.success('Reintentando el análisis')
      router.push(`/historial/${analysisId}`)
      router.refresh()
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        // El crédito ya está consumido: el análisis sigue en curso.
        toast('El análisis ya está en curso')
        router.push(`/historial/${analysisId}`)
        router.refresh()
        return
      }
      if (error instanceof ApiError && error.status === 402) {
        if (inlineFeedback) {
          setErrorKind('no_credits')
        } else {
          toast.error('No tienes créditos. Compra un plan para reintentar.')
          router.push('/precios')
        }
        return
      }
      // El archivo pudo borrarse entre la carga de la página y el clic.
      if (inlineFeedback) {
        setErrorKind('retry_failed')
      } else {
        toast.error('No pudimos reintentar con el archivo guardado. Sube la cartola de nuevo.')
        router.push('/analisis')
      }
    } finally {
      setLoading(false)
    }
  }

  const button = (
    <button
      type="button"
      onClick={handleRetry}
      disabled={loading}
      aria-busy={loading}
      className={cn(base, 'disabled:cursor-not-allowed disabled:opacity-60', inlineFeedback && 'w-full', className)}
    >
      {loading ? (
        <Loader2 className={cn(icon, 'animate-spin')} aria-hidden="true" />
      ) : (
        <RotateCcw className={icon} aria-hidden="true" />
      )}
      {loading ? 'Reintentando…' : 'Reintentar'}
    </button>
  )

  if (!inlineFeedback) return button

  return (
    <div className="w-full space-y-2.5" onClick={(event) => event.stopPropagation()}>
      {button}
      {errorKind ? (
        <div
          role="alert"
          className="rounded-xl border border-danger-200 bg-danger-50 p-3 text-left text-xs text-danger-700 dark:border-danger-500/25 dark:bg-danger-500/10 dark:text-danger-500"
        >
          <p className="flex items-start gap-2 font-semibold">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {errorKind === 'no_credits' ? 'Sin créditos para reintentar' : 'No pudimos reencolar el análisis'}
          </p>
          <p className="mt-1 leading-relaxed">
            {errorKind === 'no_credits'
              ? 'Tu archivo sigue guardado, pero necesitas un crédito disponible para volver a procesarlo. No se hizo ningún cargo en este intento.'
              : 'No se pudo reencolar el archivo guardado (pudo expirar o borrarse). Puedes intentarlo de nuevo o subir la cartola desde cero.'}
          </p>
          <Link
            href={errorKind === 'no_credits' ? '/precios' : '/analisis'}
            className="mt-2 inline-flex items-center rounded-md px-1 py-0.5 font-semibold text-danger-700 underline underline-offset-2 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger-600 dark:text-danger-500"
          >
            {errorKind === 'no_credits' ? 'Ver planes y créditos' : 'Subir la cartola de nuevo'}
          </Link>
        </div>
      ) : null}
    </div>
  )
}
