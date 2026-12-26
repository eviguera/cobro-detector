'use client'

import { AlertCircle, CheckCircle2, FileDown, Loader2, RotateCcw } from 'lucide-react'
import { useId, useState } from 'react'
import { formatCLP, getAnomalyTypeLabel, getSeverityLabel } from '@/lib/utils'
import { escapeXml } from '@/lib/security'
import { SEVERITY } from '@/lib/constants'
// Carga diferida: docx/pdf-lib son pesados; se importan solo al descargar.
import { Button } from '@/components/ui/button'
import { trackEvent } from '@/lib/product-events'
import { bankClaimChannel } from '@/lib/claim-channels'
import { useReportSelection } from '@/components/analysis/report-selection'
import { anomalyKey } from '@/lib/finding-key'
import type { Analysis, DetectedAnomaly, ParsedTransaction } from '@/domain'

interface Props {
  analysis: Analysis
  anomalies: DetectedAnomaly[]
  transactions: ParsedTransaction[]
  /** Texto del botón (por defecto "Descargar carta"). */
  label?: string
  /** Oculta el selector de formato: solo se ofrece PDF. */
  hideFormatSelect?: boolean
  /** `stacked` apila selector y botón a ancho completo (panel de acción del resumen). */
  layout?: 'inline' | 'stacked'
  size?: 'default' | 'lg'
  className?: string
  /** Nombre del reclamante para prellenar la carta (no se envía a telemetría). */
  claimantName?: string
}

type DownloadStatus = 'idle' | 'loading' | 'success' | 'error'

function buildTransactionTable(anomaly: DetectedAnomaly, txMap: Map<string, ParsedTransaction>): string {
  const txs = anomaly.transactionRefs
    .map(id => txMap.get(id))
    .filter((t): t is ParsedTransaction => !!t)

  if (txs.length === 0) {
    return `<p style="font-size:11px;color:#6b7280;margin-top:8px;">(No se encontraron las transacciones en los datos originales. Usa los IDs de referencia para identificarlas en tu estado de cuenta.)</p>`
  }

  const isSingleCharge = anomaly.type === 'unknown_charge' || (anomaly.type === 'incorrect_charge' && txs.length === 1)

  const rows = txs.map((tx, idx) => {
    let badge = ''
    if (isSingleCharge) {
      badge = '<span style="background:#fee2e2;color:#991b1b;padding:2px 8px;border-radius:99px;font-size:10px;font-weight:600;">A REVERSAR</span>'
    } else if (idx === 0 && anomaly.type === 'duplicate_commission') {
      badge = '<span style="background:#d1fae5;color:#065f46;padding:2px 8px;border-radius:99px;font-size:10px;font-weight:600;">Original</span>'
    } else {
      badge = '<span style="background:#fee2e2;color:#991b1b;padding:2px 8px;border-radius:99px;font-size:10px;font-weight:600;">A REVERSAR</span>'
    }

    const dangerRow = badge.includes('REVERSAR') ? 'background:#fff5f5;' : ''

    return `<tr style="${dangerRow}">
      <td style="font-family:monospace;font-size:11px;">${escapeXml(tx.id)}</td>
      <td>${escapeXml(tx.date)}</td>
      <td style="max-width:200px;word-break:break-word;">${escapeXml(tx.description)}</td>
      <td>${escapeXml(tx.category ?? '—')}</td>
      <td style="text-align:right;color:#dc2626;font-family:monospace;">$${Math.abs(tx.amount).toLocaleString('es-CL')}</td>
      <td>${badge}</td>
    </tr>`
  }).join('')

  return `<table style="width:100%;border-collapse:collapse;font-size:12px;margin:8px 0;">
    <thead>
      <tr>
        <th style="background:#f9fafb;text-align:left;padding:8px 10px;font-weight:600;font-size:10px;color:#6b7280;text-transform:uppercase;letter-spacing:0.3px;border-bottom:1px solid #e5e7eb;">ID</th>
        <th style="background:#f9fafb;text-align:left;padding:8px 10px;font-weight:600;font-size:10px;color:#6b7280;text-transform:uppercase;letter-spacing:0.3px;border-bottom:1px solid #e5e7eb;">Fecha</th>
        <th style="background:#f9fafb;text-align:left;padding:8px 10px;font-weight:600;font-size:10px;color:#6b7280;text-transform:uppercase;letter-spacing:0.3px;border-bottom:1px solid #e5e7eb;">Descripción</th>
        <th style="background:#f9fafb;text-align:left;padding:8px 10px;font-weight:600;font-size:10px;color:#6b7280;text-transform:uppercase;letter-spacing:0.3px;border-bottom:1px solid #e5e7eb;">Categoría</th>
        <th style="background:#f9fafb;text-align:right;padding:8px 10px;font-weight:600;font-size:10px;color:#6b7280;text-transform:uppercase;letter-spacing:0.3px;border-bottom:1px solid #e5e7eb;">Monto</th>
        <th style="background:#f9fafb;text-align:left;padding:8px 10px;font-weight:600;font-size:10px;color:#6b7280;text-transform:uppercase;letter-spacing:0.3px;border-bottom:1px solid #e5e7eb;">Estado</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>`
}

function getClaimInstructions(type: string): string {
  switch (type) {
    case 'duplicate_commission':
      return 'Presenta este reporte en sucursal o a tu ejecutivo de cuenta. Solicita el reverso de la comisión duplicada citando los IDs y montos listados. Cita la Ley del Consumidor Art. 3. El banco tiene 10 días hábiles para responder.'
    case 'installment_error':
      return 'Solicita el recálculo de las cuotas. Muestra el comprobante original de la venta en cuotas sin interés junto con las transacciones marcadas en este reporte. Si el banco no corrige, reclama en la CMF.'
    case 'unknown_charge':
      return 'Solicita al banco el detalle por escrito de este cargo. Si no pueden justificarlo en 10 días hábiles, exige el reverso inmediato. Puedes escalar a la CMF (cmfchile.cl) si no hay respuesta.'
    case 'incorrect_charge':
      return 'Revisa el detalle del cobro y compáralo con tus registros. Si no corresponde, presenta este reporte en el banco solicitando el reverso del cargo con los datos aquí indicados.'
    default:
      return 'Presenta este reporte en sucursal o a tu ejecutivo. Solicita el reverso del cobro injustificado. El banco tiene 10 días hábiles para responder.'
  }
}

const FORMAT_LABEL: Record<'pdf' | 'docx' | 'html', string> = {
  pdf: 'PDF',
  docx: 'Word (DOCX)',
  html: 'HTML',
}

export default function DownloadReportButton({
  analysis: baseAnalysis,
  anomalies: allAnomalies,
  transactions,
  label,
  hideFormatSelect = false,
  layout = 'inline',
  size = 'default',
  className,
  claimantName,
}: Props) {
  const selection = useReportSelection()
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const selectId = `report-format-${uid}`
  const hintId = `report-hint-${uid}`

  const anomalies = allAnomalies.filter((anomaly) => selection.isSelected(anomalyKey(anomaly)))
  const selectedTotal = anomalies.reduce(
    (sum, anomaly) => sum + Math.abs(anomaly.recoverableAmount),
    0
  )
  const analysis = { ...baseAnalysis, recoverable_amount: selectedTotal }

  const isBackupOnly = allAnomalies.length === 0
  const hasSelection = isBackupOnly || anomalies.length > 0

  const [status, setStatus] = useState<DownloadStatus>('idle')
  const [format, setFormat] = useState<'pdf' | 'docx' | 'html'>('pdf')
  const [successFileName, setSuccessFileName] = useState('')
  const [errorMessage, setErrorMessage] = useState('')

  const loading = status === 'loading'
  const effectiveFormat: 'pdf' | 'docx' | 'html' = isBackupOnly ? 'html' : format

  const generateHTML = () => {
    const totalRecoverable = formatCLP(analysis.recoverable_amount)
    const date = new Date(analysis.created_at).toLocaleDateString('es-CL')
    const today = new Date().toLocaleDateString('es-CL')
    const bankChannel = bankClaimChannel(analysis.bank)

    const txMap = new Map<string, ParsedTransaction>()
    transactions.forEach(tx => txMap.set(tx.id, tx))

    const high = anomalies.filter(a => a.severity === 'high').length
    const medium = anomalies.filter(a => a.severity === 'medium').length
    const low = anomalies.filter(a => a.severity === 'low').length

    const cobroCards = anomalies.map((a, i) => {
      const count = a.transactionRefs?.length || 1
      return `<div class="cobro" style="border:1px solid #e5e7eb;border-left:5px solid;${SEVERITY[a.severity]?.borderStyle ?? 'border-left-color:#6b7280;'}border-radius:10px;padding:20px 22px;margin-bottom:16px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:12px;">
          <div>
            <div style="font-size:13px;font-weight:700;color:#111827;">Cobro Nº ${i + 1} — ${getAnomalyTypeLabel(a.type)}</div>
            <div style="display:flex;gap:6px;align-items:center;margin-top:6px;">
              <span style="font-size:10px;font-weight:600;padding:3px 10px;border-radius:99px;${SEVERITY[a.severity]?.badgeStyle ?? ''}">${getSeverityLabel(a.severity)}</span>
              <span style="font-size:10px;font-weight:600;padding:3px 10px;border-radius:99px;background:#f3f4f6;color:#374151;">${getAnomalyTypeLabel(a.type)}</span>
              ${count > 1 ? `<span style="font-size:10px;color:#6b7280;">${count} transacciones involucradas</span>` : ''}
            </div>
          </div>
          <div style="text-align:right;">
            <div style="font-size:10px;color:#6b7280;text-transform:uppercase;font-weight:600;">A reclamar</div>
            <div style="font-size:20px;font-weight:800;color:#dc2626;">${formatCLP(a.recoverableAmount)}</div>
          </div>
        </div>

        <p style="font-size:14px;font-weight:600;color:#111827;margin-bottom:4px;">${escapeXml(a.title)}</p>
        <p style="font-size:12px;color:#6b7280;margin-bottom:4px;">${escapeXml(a.description)}</p>
        ${a.detail ? `<p style="font-size:11px;color:#6b7280;margin-bottom:8px;padding:8px 10px;background:#f9fafb;border-radius:6px;font-family:monospace;">${escapeXml(a.detail)}</p>` : ''}

        ${buildTransactionTable(a, txMap)}

        <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:12px 14px;margin-top:12px;">
          <p style="font-size:11px;color:#92400e;margin:0;"><strong style="color:#78350f;">¿Cómo reclamar?</strong> ${getClaimInstructions(a.type)}</p>
        </div>
      </div>`
    }).join('')

    return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<title>Reporte CobroDetector · ${escapeXml(analysis.file_name)}</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif; color: #111827; padding: 40px 48px; max-width: 840px; margin: 0 auto; line-height: 1.5; }
  .header { border-bottom: 3px solid #2563eb; padding-bottom: 24px; margin-bottom: 28px; }
  .logo { font-size: 18px; font-weight: 700; color: #2563eb; margin-bottom: 6px; letter-spacing: -0.3px; }
  .logo span { color: #111827; }
  .title { font-size: 26px; font-weight: 800; color: #111827; margin: 12px 0 6px; letter-spacing: -0.5px; }
  .subtitle { font-size: 13px; color: #6b7280; display: flex; flex-wrap: wrap; gap: 6px 16px; }
  .subtitle strong { color: #374151; }
  .metrics { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin: 28px 0; }
  .metric { background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 10px; padding: 18px; }
  .metric-label { font-size: 11px; font-weight: 600; color: #6b7280; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 6px; }
  .metric-value { font-size: 26px; font-weight: 800; color: #111827; }
  .metric-value.danger { color: #dc2626; }
  .metric-value.success { color: #059669; }
  .metric-sub { font-size: 11px; color: #4b5563; margin-top: 2px; }
  .total-banner { background: #dc2626; color: white; border-radius: 12px; padding: 20px 24px; margin: 24px 0; display: flex; justify-content: space-between; align-items: center; }
  .total-banner .label { font-size: 12px; font-weight: 600; opacity: 0.9; text-transform: uppercase; letter-spacing: 0.5px; }
  .total-banner .label-sub { font-size: 11px; opacity: 0.7; margin-top: 2px; }
  .total-banner .value { font-size: 30px; font-weight: 800; }
  .ai-summary { background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 10px; padding: 18px 20px; margin: 24px 0; }
  .ai-summary .ai-label { font-size: 10px; font-weight: 700; color: #1d4ed8; text-transform: uppercase; letter-spacing: 0.8px; margin-bottom: 6px; }
  .ai-summary p { font-size: 13px; color: #1e40af; line-height: 1.7; }
  .section-title { font-size: 15px; font-weight: 700; color: #111827; margin: 32px 0 14px; padding-bottom: 8px; border-bottom: 2px solid #e5e7eb; display: flex; align-items: center; gap: 8px; }
  .section-count { font-size: 12px; font-weight: 500; color: #6b7280; }
  .cobro { page-break-inside: avoid; }
  .instructions { background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 10px; padding: 20px 24px; margin-top: 28px; }
  .instructions h3 { font-size: 13px; font-weight: 700; color: #111827; margin-bottom: 10px; }
  .instructions ol { font-size: 12px; color: #374151; padding-left: 20px; line-height: 2; }
  .cmf-box { background: #fef2f2; border: 1px solid #fecaca; border-radius: 10px; padding: 16px 20px; margin-top: 16px; }
  .cmf-box p { font-size: 12px; color: #991b1b; margin: 0; }
  .cmf-box strong { color: #7f1d1d; }
  .footer { margin-top: 40px; padding-top: 16px; border-top: 1px solid #e5e7eb; font-size: 10px; color: #6b7280; text-align: center; line-height: 1.8; }
  .footer strong { color: #374151; }
  @media print { body { padding: 20px 30px; } .cobro { break-inside: avoid; } }
</style>
</head>
<body>

<div class="header">
  <div class="logo"><span style="color:#2563eb;">Cobro</span><span>Detector</span></div>
  <h1 class="title">${isBackupOnly ? 'Informe de Revisión de Cartola' : 'Reporte de Cobros Injustificados'}</h1>
  <div class="subtitle">
    <span>Archivo: <strong>${escapeXml(analysis.file_name)}</strong></span>
    <span style="color:#6b7280;">·</span>
    <span>Banco: <strong>${escapeXml(analysis.bank ?? 'No detectado')}</strong></span>
    <span style="color:#6b7280;">·</span>
    <span>Analizado: <strong>${date}</strong></span>
  </div>
</div>

<div class="metrics">
  <div class="metric">
    <div class="metric-label">Transacciones analizadas</div>
    <div class="metric-value">${analysis.total_transactions}</div>
    <div class="metric-sub">Estado de cuenta completo</div>
  </div>
  <div class="metric">
    <div class="metric-label">Anomalías detectadas</div>
    <div class="metric-value danger">${anomalies.length}</div>
    <div class="metric-sub">${high} alta · ${medium} media · ${low} baja</div>
  </div>
  <div class="metric">
    <div class="metric-label">Estado</div>
    <div class="metric-value success" style="font-size:16px;">Completado ✓</div>
    <div class="metric-sub">Revisión completada</div>
  </div>
</div>

${analysis.ai_summary ? `
<div class="ai-summary">
  <div class="ai-label">Resumen del análisis</div>
  <p>${escapeXml(analysis.ai_summary)}</p>
</div>` : ''}

<div class="total-banner">
  <div>
    <div class="label">${isBackupOnly ? 'Monto reclamable en esta cartola' : 'Monto total recuperable estimado'}</div>
    <div class="label-sub">${isBackupOnly ? 'No se detectaron cobros con criterios de reclamo' : 'Suma de los cobros seleccionados en esta cartola'}</div>
  </div>
  <div class="value">${totalRecoverable}</div>
</div>

${anomalies.length > 0 ? `
<div class="section-title">
  Detalle de Cobros a Reclamar
  <span class="section-count">(${anomalies.length} cobro${anomalies.length !== 1 ? 's' : ''})</span>
</div>
${cobroCards}
` : '<p style="font-size:13px;color:#374151;margin:24px 0;">No encontramos cobros injustificados en las transacciones revisadas. Este informe sirve como respaldo de tu revisión periódica.</p>'}

<div class="instructions">
  <h3>Cómo usar este documento</h3>
  <ol>
    <li><strong>Guarda este archivo</strong> como respaldo o guárdalo como PDF desde tu navegador (Ctrl+P o Cmd+P → Guardar como PDF)</li>
    ${anomalies.length > 0 ? `<li><strong>Presenta el reclamo</strong> en ${escapeXml(bankChannel)} con el detalle de IDs, fechas y montos de este reporte</li>
    <li><strong>Guarda el comprobante</strong> del reclamo. El banco tiene <strong>10 días hábiles</strong> para responder por ley</li>` : ''}
    <li><strong>Si más adelante detectas un cobro</strong> o el banco no responde, revisa tu cartola en <strong>cmfchile.cl</strong> o llama al <strong>800 700 100</strong></li>
  </ol>
</div>

<div class="footer">
  <p><strong>CobroDetector</strong> · Reporte generado automáticamente el ${today}</p>
  <p>Este documento es un respaldo de revisión de estado de cuenta y no constituye asesoría legal.</p>
</div>

</body>
</html>`
  }

  const handleDownload = async () => {
    if (loading || !hasSelection) return
    setStatus('loading')
    setErrorMessage('')

    const extension = effectiveFormat === 'docx' ? 'docx' : effectiveFormat
    const fileName = isBackupOnly
      ? `informe-revision-${analysis.id.slice(0, 8)}.html`
      : `reporte-cobros-${analysis.id.slice(0, 8)}.${extension}`

    try {
      let blob: Blob

      if (effectiveFormat === 'html') {
        blob = new Blob([generateHTML()], { type: 'text/html;charset=utf-8' })
      } else {
        const { generatePDFDocument, generateWordDocument } = await import('@/lib/document-generator')
        const date = new Date(analysis.created_at).toLocaleDateString('es-CL')
        const letterData = {
          analysis,
          anomalies,
          bankName: analysis.bank ?? undefined,
          ...(claimantName ? { userName: claimantName } : {}),
          date,
        }

        if (effectiveFormat === 'pdf') {
          const bytes = await generatePDFDocument(letterData)
          blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' })
        } else {
          const bytes = await generateWordDocument(letterData)
          blob = new Blob([new Uint8Array(bytes)], {
            type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          })
        }
      }

      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = fileName
      a.click()
      URL.revokeObjectURL(url)

      // Eventos de éxito real: solo se emiten después de generar el archivo y
      // disparar la descarga. Un informe sin hallazgos no es carta de reclamo.
      void trackEvent('report_downloaded', { analysis_id: analysis.id, format: effectiveFormat })
      if (!isBackupOnly) {
        void trackEvent('claim_letter_generated', {
          analysis_id: analysis.id,
          format: effectiveFormat,
          findings: anomalies.length,
        })
      }

      setSuccessFileName(fileName)
      setStatus('success')
    } catch {
      // Generación fallida: no se emitió ningún evento de éxito y el usuario
      // conserva el contexto, la selección y el formato elegido.
      setStatus('error')
      setErrorMessage(
        `No pudimos generar tu archivo ${FORMAT_LABEL[effectiveFormat]}. Tu reporte sigue aquí: revisa tu conexión o prueba otro formato (PDF es el más compatible) y haz clic en «Reintentar descarga».`
      )
      // Solo error inline con role="alert" (evita doble anuncio de lector de pantalla).
    }
  }

  const showFormatSelect = !hideFormatSelect && !isBackupOnly
  const buttonLabel = isBackupOnly
    ? (label ?? 'Descargar informe de revisión')
    : `${label ?? 'Descargar carta'} (${anomalies.length})`

  return (
    <div className={layout === 'stacked' ? `flex w-full flex-col gap-2.5 ${className ?? ''}` : `flex flex-col gap-2.5 ${className ?? ''}`}>
      <div className={layout === 'stacked' ? 'flex w-full flex-col gap-2' : 'flex flex-wrap items-center gap-2'}>
        {showFormatSelect ? (
          layout === 'stacked' ? (
            <div className="flex w-full items-center justify-between gap-2">
              <label htmlFor={selectId} className="text-xs font-medium text-muted-foreground">
                Formato del reporte
              </label>
              <select
                id={selectId}
                value={format}
                onChange={(event) => {
                  setFormat(event.target.value as 'pdf' | 'docx' | 'html')
                  if (status === 'error') {
                    setStatus('idle')
                    setErrorMessage('')
                  }
                }}
                disabled={loading}
                aria-describedby={!hasSelection || status === 'error' || status === 'success' ? hintId : undefined}
                className="h-9 min-w-0 rounded-lg border border-input bg-card px-2.5 text-xs font-medium text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
              >
                <option value="pdf">PDF</option>
                <option value="docx">Word (DOCX)</option>
                <option value="html">HTML</option>
              </select>
            </div>
          ) : (
            <>
              <label htmlFor={selectId} className="sr-only">
                Formato del reporte
              </label>
              <select
                id={selectId}
                value={format}
                onChange={(event) => {
                  setFormat(event.target.value as 'pdf' | 'docx' | 'html')
                  if (status === 'error') {
                    setStatus('idle')
                    setErrorMessage('')
                  }
                }}
                disabled={loading}
                aria-describedby={!hasSelection || status === 'error' || status === 'success' ? hintId : undefined}
                className="h-10 min-w-0 rounded-xl border border-input bg-card px-3 text-sm text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
              >
                <option value="pdf">PDF</option>
                <option value="docx">Word (DOCX)</option>
                <option value="html">HTML</option>
              </select>
            </>
          )
        ) : null}
        <Button
          onClick={() => void handleDownload()}
          disabled={loading || !hasSelection}
          variant="default"
          size={size}
          aria-busy={loading}
          aria-describedby={!hasSelection || status !== 'idle' ? hintId : undefined}
          className={layout === 'stacked' ? 'w-full' : undefined}
        >
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <FileDown className="h-4 w-4" aria-hidden="true" />
          )}
          {loading ? `Generando ${FORMAT_LABEL[effectiveFormat]}…` : buttonLabel}
        </Button>
      </div>

      {/* Live region persistente para carga, éxito y guía de selección (WCAG 4.1.3). */}
      <div id={hintId} role="status" aria-live="polite" className="empty:hidden">
        {loading ? (
          <p className="flex items-center gap-2 rounded-xl border border-border bg-secondary/40 px-3 py-2 text-xs text-foreground">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" aria-hidden="true" />
            Generando tu documento en tu navegador. No cierres ni recargues esta pestaña.
          </p>
        ) : status === 'success' ? (
          <div className="rounded-xl border border-success-200 bg-success-50 px-3 py-2.5 text-xs text-success-700 dark:border-success-500/25 dark:bg-success-500/10 dark:text-success-500">
            <p className="flex items-start gap-2 font-semibold">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success-600 dark:text-success-500" aria-hidden="true" />
              Descarga iniciada
            </p>
            <p className="mt-1 leading-relaxed">Guardamos «{successFileName}». Revisa tu carpeta de Descargas; puedes volver a descargarlo o cambiar el formato cuando quieras.</p>
          </div>
        ) : !hasSelection ? (
          <div className="rounded-xl border border-border bg-secondary/40 px-3 py-2.5 text-xs leading-relaxed text-foreground">
            <p>No seleccionaste hallazgos para incluir. La carta necesita al menos uno.</p>
            <button
              type="button"
              onClick={selection.selectAll}
              className="mt-1.5 inline-flex items-center rounded-md px-1 py-0.5 font-semibold text-primary underline underline-offset-2 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Incluir todos los hallazgos
            </button>
          </div>
        ) : null}
      </div>

      {/* Error inline persistente (no solo toast): no redirige ni pierde contexto. */}
      {status === 'error' && !loading ? (
        <div
          role="alert"
          className="rounded-xl border border-danger-200 bg-danger-50 px-3.5 py-3 text-xs text-danger-700 dark:border-danger-500/25 dark:bg-danger-500/10 dark:text-danger-500"
        >
          <p className="flex items-start gap-2 font-semibold">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            Error al generar el documento
          </p>
          <p className="mt-1 leading-relaxed">{errorMessage}</p>
          <button
            type="button"
            onClick={() => void handleDownload()}
            className="mt-2.5 inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-danger-200 bg-card px-3 font-semibold text-danger-700 transition-colors hover:bg-danger-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger-600 dark:border-danger-500/30 dark:text-danger-500 dark:hover:bg-danger-500/15"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reintentar descarga
          </button>
        </div>
      ) : null}
    </div>
  )
}
