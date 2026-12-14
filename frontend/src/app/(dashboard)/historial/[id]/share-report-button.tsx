'use client'

import { Share2 } from 'lucide-react'
import { toast } from 'sonner'
import { trackEvent } from '@/lib/product-events'

interface Props {
  analysisId: string
  fileName: string
  className?: string
}

/**
 * Comparte el enlace al reporte con la Web Share API en móvil y, cuando el
 * navegador no la soporta, copia el enlace al portapapeles.
 */
export default function ShareReportButton({ analysisId, fileName, className }: Props) {
  const handleShare = async () => {
    const url = typeof window !== 'undefined' ? window.location.href : ''
    const title = 'Reporte CobroDetector'
    const text = `Reporte de cobros injustificados · ${fileName}`

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, text, url })
        void trackEvent('report_shared', { analysis_id: analysisId, method: 'native' })
      } catch {
        // El usuario canceló el share sheet: no es un error.
      }
      return
    }

    try {
      await navigator.clipboard.writeText(url)
      toast.success('Enlace copiado al portapapeles')
      void trackEvent('report_shared', { analysis_id: analysisId, method: 'clipboard' })
    } catch {
      toast.error('No pudimos copiar el enlace')
    }
  }

  return (
    <button
      type="button"
      onClick={handleShare}
      className={`inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-[13px] font-semibold text-foreground transition-colors hover:bg-secondary ${className ?? ''}`}
    >
      <Share2 className="h-4 w-4" aria-hidden="true" />
      Compartir
    </button>
  )
}
