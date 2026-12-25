'use client'

import { useEffect, useRef } from 'react'
import { trackEvent } from '@/lib/product-events'

interface ReportViewedTrackerProps {
  analysisId: string
}

/**
 * Emite `report_viewed` una sola vez por análisis y sesión de navegador.
 *
 * Es un evento de VISTA (se dispara al abrir el expediente con reporte
 * desbloqueado). La guarda por ref evita la doble invocación de efectos de
 * React StrictMode y la de sessionStorage evita recalcularlo en cada
 * navegación/refresh de la misma pestaña.
 */
export function ReportViewedTracker({ analysisId }: ReportViewedTrackerProps) {
  const sentFor = useRef<string | null>(null)

  useEffect(() => {
    if (sentFor.current === analysisId) return
    sentFor.current = analysisId

    const storageKey = `cd_tracked_report_viewed_${analysisId}`
    try {
      if (window.sessionStorage.getItem(storageKey)) return
      window.sessionStorage.setItem(storageKey, '1')
    } catch {
      // sessionStorage bloqueado: se permite el evento antes que omitirlo.
    }

    void trackEvent('report_viewed', { analysis_id: analysisId })
  }, [analysisId])

  return null
}
