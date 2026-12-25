'use client'

import { useState } from 'react'
import { AlertCircle, CheckCircle2, Share2 } from 'lucide-react'
import { toast } from 'sonner'
import { trackEvent } from '@/lib/product-events'

interface Props {
  analysisId: string
  fileName: string
  className?: string
}

type ShareFeedback =
  | { type: 'success'; message: string }
  | { type: 'error'; message: string; url: string }
  | null

/**
 * Comparte el enlace al reporte con la Web Share API en móvil y, cuando el
 * navegador no la soporta, copia el enlace al portapapeles.
 * Si el portapapeles falla, ofrece el enlace en un campo listo para copiar
 * manualmente (error inline con role="alert", sin perder contexto).
 */
export default function ShareReportButton({ analysisId, fileName, className }: Props) {
  const [feedback, setFeedback] = useState<ShareFeedback>(null)

  const copyToClipboard = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      toast.success('Enlace copiado al portapapeles')
      setFeedback({ type: 'success', message: 'Enlace copiado al portapapeles.' })
      void trackEvent('report_shared', { analysis_id: analysisId, method: 'clipboard' })
    } catch {
      setFeedback({
        type: 'error',
        message: 'No pudimos copiar el enlace automáticamente. Cópialo manualmente desde este campo:',
        url,
      })
      toast.error('No pudimos copiar el enlace')
    }
  }

  const handleShare = async () => {
    const url = typeof window !== 'undefined' ? window.location.href : ''
    const title = 'Reporte CobroDetector'
    const text = `Reporte de cobros injustificados · ${fileName}`

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, text, url })
        void trackEvent('report_shared', { analysis_id: analysisId, method: 'native' })
        setFeedback({ type: 'success', message: 'Compartido correctamente.' })
        return
      } catch (error) {
        // Cancelar el share sheet no es un error; otro fallo cae al portapapeles.
        if (error instanceof Error && error.name === 'AbortError') return
      }
    }

    await copyToClipboard(url)
  }

  return (
    <div className="min-w-0 space-y-2">
      <button
        type="button"
        onClick={() => void handleShare()}
        className={`inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-[13px] font-semibold text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${className ?? ''}`}
      >
        <Share2 className="h-4 w-4" aria-hidden="true" />
        Compartir
      </button>

      <div role="status" aria-live="polite" className="empty:hidden">
        {feedback?.type === 'success' ? (
          <p className="flex items-center gap-1.5 rounded-lg bg-secondary/50 px-2.5 py-1.5 text-xs text-foreground">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success-600 dark:text-success-500" aria-hidden="true" />
            {feedback.message}
          </p>
        ) : null}
      </div>

      {feedback?.type === 'error' ? (
        <div
          role="alert"
          className="w-full max-w-xs rounded-xl border border-danger-200 bg-danger-50 p-2.5 text-xs text-danger-700 dark:border-danger-500/25 dark:bg-danger-500/10 dark:text-danger-500"
        >
          <p className="flex items-start gap-1.5 font-medium">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {feedback.message}
          </p>
          <input
            type="text"
            readOnly
            value={feedback.url}
            aria-label="Enlace del reporte para copiar manualmente"
            onFocus={(event) => event.currentTarget.select()}
            className="mt-2 h-9 w-full rounded-lg border border-input bg-card px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
      ) : null}
    </div>
  )
}
