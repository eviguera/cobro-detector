'use client'

import { useState, type MouseEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Loader2, RotateCcw } from 'lucide-react'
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
}: Props) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)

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
        return
      }
      if (error instanceof ApiError && error.status === 402) {
        toast.error('No tienes créditos. Compra un plan para reintentar.')
        router.push('/precios')
        return
      }
      // El archivo pudo borrarse entre la carga de la página y el clic.
      toast.error('No pudimos reintentar con el archivo guardado. Sube la cartola de nuevo.')
      router.push('/analisis')
    } finally {
      setLoading(false)
    }
  }

  return (
    <button
      type="button"
      onClick={handleRetry}
      disabled={loading}
      className={cn(base, 'disabled:cursor-not-allowed disabled:opacity-60', className)}
    >
      {loading ? (
        <Loader2 className={cn(icon, 'animate-spin')} aria-hidden="true" />
      ) : (
        <RotateCcw className={icon} aria-hidden="true" />
      )}
      Reintentar
    </button>
  )
}
