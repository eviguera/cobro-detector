import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { notFound, redirect } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Lock,
  ShieldCheck,
  FileText,
  ClipboardList,
  Building2,
  Check,
} from 'lucide-react'
import { formatCLP, formatDate, getStatusLabel } from '@/lib/utils'
import type { DetectedAnomaly, ParsedTransaction, Analysis } from '@/domain'
import { buildAnalysisInsights, type AnalysisInsights } from '@/lib/analysis-insights'
import { bankClaimChannel } from '@/lib/claim-channels'
import { Card } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PriorityGauge } from '@/components/analysis/priority-gauge'
import { FindingsExplorer } from '@/components/analysis/findings-explorer'
import { RecoveryPlan } from '@/components/analysis/recovery-plan'
import { TypeBreakdown } from '@/components/analysis/type-breakdown'
import { ClaimTracker, type ClaimRow } from '@/components/analysis/claim-tracker'
import { ReportSelectionProvider } from '@/components/analysis/report-selection'
import { findingKey } from '@/lib/finding-key'
import { TransactionsTable } from '@/components/analysis/transactions-table'

import DownloadReportButton from './download-report-button'
import PaywallButton from './paywall-button'
import AutoRefresh from './auto-refresh'
import ShareReportButton from './share-report-button'
import { RetryAnalysisButton } from '@/components/analysis/retry-analysis-button'
import { ReportViewedTracker } from '@/components/analytics/report-viewed-tracker'
import { BankLogo } from '@/components/bank-logo'

interface Props {
  params: Promise<{ id: string }>
}

export const metadata: Metadata = { title: 'Detalle del análisis' }

const PRIORITY_BADGE: Record<AnalysisInsights['priority'], { label: string; className: string }> = {
  alta: {
    label: 'Prioridad alta',
    className: 'border-danger-200 bg-danger-50 text-danger-700 dark:border-danger-500/25 dark:bg-danger-500/10 dark:text-danger-500',
  },
  media: {
    label: 'Prioridad media',
    className: 'border-warning-200 bg-warning-50 text-warning-700 dark:border-warning-500/25 dark:bg-warning-500/10 dark:text-warning-500',
  },
  baja: {
    label: 'Prioridad baja',
    className: 'border-border bg-secondary/60 text-foreground',
  },
  ninguna: {
    label: 'Sin hallazgos',
    className: 'border-success-200 bg-success-50 text-success-700 dark:border-success-500/25 dark:bg-success-500/10 dark:text-success-500',
  },
}

export default async function AnalysisDetailPage({ params }: Props) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  // La base aplica el paywall: get_analysis_report no devuelve
  // anomalies/raw_data/ai_summary mientras el reporte esté bloqueado, y nunca
  // devuelve las llaves de cifrado.
  const { data: analysisData } = await supabase.rpc('get_analysis_report', {
    p_analysis_id: id,
  })

  const analysis = analysisData as unknown as Analysis | null
  if (!analysis) notFound()

  const { data: claimData } = await supabase
    .from('claim_tracking')
    .select('status, sent_at, response_at, notes')
    .eq('analysis_id', id)
    .eq('user_id', user.id)
    .maybeSingle()
  const claim = claimData as ClaimRow | null

  const anomalies = (analysis.anomalies ?? []) as unknown as DetectedAnomaly[]
  const transactions = (analysis.raw_data ?? []) as unknown as ParsedTransaction[]
  const flaggedIds = Array.from(new Set(anomalies.flatMap((anomaly) => anomaly.transactionRefs)))

  const insights = buildAnalysisInsights({
    anomalies: analysis.anomalies,
    totalTransactions: analysis.total_transactions,
    recoverableAmount: analysis.recoverable_amount,
    bank: analysis.bank,
    hasAiSummary: Boolean(analysis.ai_summary),
  })

  const anomalyKeys = insights.findings.map(findingKey)

  const reportUnlocked =
    analysis.status === 'completed' ||
    (analysis.status === 'awaiting_payment' && (analysis.recoverable_amount ?? 0) <= 0)

  const metadataName = (user.user_metadata as { full_name?: unknown } | undefined)?.full_name
  const claimantName =
    typeof metadataName === 'string' && metadataName.trim() ? metadataName.trim() : undefined

  if (analysis.status === 'processing' || analysis.status === 'pending') {
    return (
      <div className="mx-auto max-w-2xl animate-fade-in">
        <AutoRefresh />
        <Link href="/historial" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Volver al historial
        </Link>

        <Card className="p-6 sm:p-8">
          <div className="text-center" role="status" aria-live="polite">
            <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
            </span>
            <p className="eyebrow-accent">Progreso del análisis</p>
            <h1 className="mt-1 font-display text-xl font-semibold tracking-tight sm:text-2xl">Análisis en proceso</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              {analysis.status === 'pending'
                ? 'Tu cartola ya está en cola y espera turno del motor de análisis.'
                : 'El motor está revisando los movimientos de tu cartola en este momento.'}
            </p>
            <p className="mt-2 break-words text-xs text-muted-foreground">
              Archivo: <strong className="text-foreground">{analysis.file_name}</strong>
            </p>
          </div>

          <ol aria-label="Etapas del análisis" className="mt-6 space-y-2 text-left">
            {[
              { label: 'Cartola subida y recibida', done: true },
              { label: analysis.status === 'pending' ? 'En cola del motor de análisis' : 'Análisis de comisiones y cobros en curso', current: true },
              { label: 'Reporte y carta listos para descargar', done: false },
            ].map((item, index) => (
              <li
                key={item.label}
                className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs sm:text-sm ${
                  item.current
                    ? 'bg-accent font-medium text-accent-foreground'
                    : 'text-muted-foreground'
                }`}
              >
                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${item.done ? 'bg-success-50 text-success-700 dark:bg-success-500/10 dark:text-success-500' : item.current ? 'bg-primary/10 text-primary' : 'bg-secondary text-muted-foreground'}`}>
                  {item.done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : index + 1}
                </span>
                <span>{item.label}</span>
              </li>
            ))}
          </ol>

          <p className="mt-4 text-center text-xs leading-relaxed text-muted-foreground">
            Esta página se actualiza sola cada pocos segundos. Puedes salir: el análisis continúa en el servidor y quedará guardado en tu historial.
          </p>
        </Card>
      </div>
    )
  }

  if (analysis.status === 'error' || analysis.status === 'failed') {
    // El worker borra el archivo en fallos de negocio; si `file_deleted_at`
    // sigue vacío, el mismo registro se puede reencolar sin volver a subirlo.
    const canRetryFromFile = !analysis.file_deleted_at

    return (
      <div className="mx-auto max-w-2xl animate-fade-in">
        <Link href="/historial" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Volver al historial
        </Link>

        <Card className="p-6 sm:p-8">
          <div className="text-center">
            <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-danger-50 text-danger-600 dark:bg-danger-500/10 dark:text-danger-500">
              <AlertTriangle className="h-6 w-6" aria-hidden="true" />
            </span>
            <h1 className="font-display text-xl font-semibold tracking-tight sm:text-2xl">El análisis no se completó</h1>
            <p className="mt-2 break-words text-sm text-muted-foreground">
              No pudimos procesar <strong className="text-foreground">{analysis.file_name}</strong>.
            </p>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              {canRetryFromFile
                ? 'Tu cartola sigue disponible de forma segura: puedes reintentar sin volver a subirla. Si un crédito fue descontado y el motor confirma el fallo, se reintegra automáticamente.'
                : 'El archivo original ya no está disponible para reprocesar; súbelo de nuevo desde la página de análisis para reintentarlo.'}
            </p>
          </div>
          <div className="mx-auto mt-6 max-w-md">
            <RetryAnalysisButton analysisId={analysis.id} canRetryFromFile={canRetryFromFile} inlineFeedback />
          </div>
        </Card>
      </div>
    )
  }

  if (analysis.status === 'awaiting_payment' && (analysis.recoverable_amount ?? 0) > 0) {
    const pct = Math.round((analysis.recoverable_amount ?? 0) * 0.2)
    return (
      <div className="mx-auto max-w-2xl animate-fade-in">
        <Link href="/historial" className="mb-3 inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Volver al historial
        </Link>

        <Card className="p-4 sm:p-7">
          <div className="text-center">
            <div className="flex flex-wrap items-center justify-center gap-2 sm:block">
              <span className="hidden h-11 w-11 items-center justify-center rounded-2xl bg-warning-50 text-warning-700 dark:bg-warning-500/10 dark:text-warning-500 sm:mx-auto sm:mb-3 sm:flex">
                <Lock className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-warning-200 bg-warning-50 px-2.5 py-0.5 text-2xs font-semibold uppercase tracking-wider text-warning-700 dark:border-warning-500/25 dark:bg-warning-500/10 dark:text-warning-500 sm:hidden">
                <Lock className="h-3 w-3" aria-hidden="true" /> Plan Platino
              </span>
              <p className="eyebrow hidden sm:block">Plan Platino</p>
            </div>
            <h1 className="mt-2 font-display text-xl font-semibold tracking-tight sm:text-2xl">Reporte listo para desbloquear</h1>
            <p className="mt-1.5 break-words text-xs text-muted-foreground">
              {analysis.file_name} · {analysis.bank ?? 'Banco no detectado'} · {formatDate(analysis.created_at)}
            </p>

            <div className="mt-4 grid grid-cols-3 gap-2 sm:gap-3">
              {[
                { label: 'Hallazgos', value: String(analysis.anomalies_count) },
                { label: 'Recuperable', value: formatCLP(analysis.recoverable_amount) },
                { label: '20% a pagar', value: formatCLP(pct) },
              ].map((metric) => (
                <div key={metric.label} className="min-w-0 rounded-xl border border-border bg-secondary/30 p-2 sm:p-3">
                  <p className="text-[10px] font-semibold uppercase leading-tight tracking-normal text-muted-foreground sm:font-mono sm:text-2xs sm:tracking-[0.14em]">
                    {metric.label}
                  </p>
                  <p className="num mt-1.5 break-words text-xs font-semibold leading-tight text-foreground sm:text-lg">{metric.value}</p>
                </div>
              ))}
            </div>

            <ul className="mt-4 space-y-1.5 text-left text-xs text-foreground sm:text-sm">
              {[
                'Detalle completo y evidencia de cada cobro detectado',
                'Carta de reclamo y reporte para descargar en PDF, Word o HTML',
                'Liberación automática apenas se confirma el pago',
              ].map((item) => (
                <li key={item} className="flex items-start gap-2 leading-snug">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success-600 dark:text-success-500" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-4 sm:mt-5">
            <PaywallButton
              analysisId={id}
              recoverableAmount={analysis.recoverable_amount ?? 0}
              fileName={analysis.file_name}
            />
          </div>

          <p className="mt-3 text-center text-[11px] leading-relaxed text-muted-foreground">
            Pago único de {formatCLP(pct)} por este reporte a través de MercadoPago. Sin suscripción ni débitos automáticos.
          </p>
        </Card>
      </div>
    )
  }

  const hasFindings = anomalies.length > 0
  const badge = PRIORITY_BADGE[insights.priority]
  const summaryText =
    analysis.ai_summary ||
    (insights.counts.total > 0
      ? `Se detectaron ${insights.counts.total} cobros que no calzan con una operación válida por ${formatCLP(insights.recoverable)}. Revisa la pestaña Hallazgos para ver la evidencia de cada uno.`
      : 'No encontramos cobros injustificados en esta cartola. Revisa los movimientos si quieres validar caso a caso.')

  return (
    <ReportSelectionProvider analysisId={analysis.id} keys={anomalyKeys}>
      {/* PR #33: report_viewed solo cuando el reporte está desbloqueado (nunca en paywall ni en proceso/error). */}
      {reportUnlocked ? <ReportViewedTracker analysisId={analysis.id} /> : null}
      <div className="animate-fade-in space-y-6 pb-4 md:pb-0">
      <header className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <Link href="/historial" className="inline-flex items-center gap-1.5 rounded-md text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Volver al historial
          </Link>
          <span className="eyebrow-accent">Expediente</span>
        </div>
        <h1 className="break-words font-display text-xl font-semibold tracking-tight sm:text-[1.85rem]">
          {analysis.file_name}
        </h1>
        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground sm:text-sm">
          <BankLogo bank={analysis.bank} size={20} decorative />
          <span>
            {analysis.bank ?? 'Banco no detectado'} · Analizado el {formatDate(analysis.created_at)} · {getStatusLabel(analysis.status)}
          </span>
        </p>
      </header>

      {/* Resumen ejecutivo + CTA de descarga arriba del fold en desktop y móvil */}
      <section
        aria-labelledby="resumen-ejecutivo-heading"
        className="dossier relative overflow-hidden p-4 pl-5 sm:p-6 sm:pl-7 lg:p-7"
      >
        <span
          className={`absolute inset-y-0 left-0 w-1 ${insights.priority === 'alta' ? 'bg-danger-500' : insights.priority === 'media' ? 'bg-warning-500' : insights.priority === 'baja' ? 'bg-primary' : 'bg-success-500'}`}
          aria-hidden="true"
        />
        <h2 id="resumen-ejecutivo-heading" className="sr-only">Resumen ejecutivo del análisis</h2>

        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[1.45fr_1fr] lg:gap-x-7 lg:gap-y-4">
          {/* Bloque A: monto recuperable, hallazgos y prioridad (siempre arriba) */}
          <div className="min-w-0 order-1 lg:col-start-1 lg:row-start-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="eyebrow">Monto recuperable</p>
              <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badge.className}`}>
                {badge.label}
              </span>
            </div>
            <p className="num-display mt-1 text-[2.1rem] font-semibold leading-none tracking-tight text-foreground sm:text-[2.85rem]">
              {formatCLP(insights.recoverable)}
            </p>

            <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span className={`inline-flex items-center rounded-full px-2 py-0.5 font-semibold ${hasFindings ? 'bg-danger-50 text-danger-700 dark:bg-danger-500/10 dark:text-danger-500' : 'bg-success-50 text-success-700 dark:bg-success-500/10 dark:text-success-500'}`}>
                {insights.counts.total} hallazgo{insights.counts.total !== 1 ? 's' : ''}
              </span>
              <span>{insights.counts.high} de prioridad alta</span>
              <span aria-hidden="true">·</span>
              <span>{analysis.total_transactions} transacciones</span>
            </div>
          </div>

          {/* Bloque B: CTA prominente de descarga (inmediatamente bajo el monto en móvil, panel lateral en desktop) */}
          <div className="min-w-0 order-2 border-t border-border pt-3.5 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:order-none lg:self-start lg:rounded-xl lg:border lg:border-border lg:bg-card lg:p-5 lg:pt-5">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <p className="text-sm font-semibold text-foreground">
                {hasFindings ? 'Descarga tu carta de reclamo' : 'Guarda tu informe de revisión'}
              </p>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {hasFindings
                ? `Incluye evidencia y montos por cobro para presentar en ${bankClaimChannel(analysis.bank)}.`
                : 'Sin hallazgos que reclamar. Descarga este respaldo en HTML para tus registros.'}
            </p>

            <div className="mt-2.5">
              <DownloadReportButton
                analysis={analysis}
                anomalies={anomalies}
                transactions={transactions}
                layout="stacked"
                size="lg"
                claimantName={claimantName}
              />
            </div>

            <div className="mt-2.5">
              <ShareReportButton
                analysisId={analysis.id}
                fileName={analysis.file_name}
                className="w-full"
              />
            </div>
          </div>

          {/* Bloque C: diagnóstico ejecutivo */}
          <div className="min-w-0 order-3 border-t border-border pt-3 lg:col-start-1 lg:row-start-2 lg:order-none">
            <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Diagnóstico</p>
            <p className="mt-1 text-xs leading-relaxed text-foreground sm:text-[13px]">
              {summaryText}
            </p>
          </div>
        </div>
      </section>

      <Tabs defaultValue="resumen">
        <TabsList className="max-w-full gap-4 overflow-x-auto sm:gap-6">
          <TabsTrigger value="resumen">Resumen</TabsTrigger>
          <TabsTrigger value="hallazgos">
            Hallazgos <span className="num ml-0.5 text-[11px] text-muted-foreground">({insights.counts.total})</span>
          </TabsTrigger>
          <TabsTrigger value="movimientos">
            Movimientos <span className="num ml-0.5 text-[11px] text-muted-foreground">({transactions.length})</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="resumen" className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
            <Card className="p-5 sm:p-6">
              <div className="flex items-center gap-2">
                <ClipboardList className="h-4 w-4 text-primary" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-foreground">Prioridad y confianza</h3>
              </div>
              <div className="mt-3">
                <PriorityGauge
                  confidence={insights.confidence}
                  confidenceLabel={insights.confidenceLabel}
                  priority={insights.priority}
                />
              </div>
              <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
                <strong className="font-semibold text-foreground">{insights.priorityReason}</strong>{' '}
                {insights.hasDiscrepancy
                  ? 'El monto guardado no coincide exactamente con la suma de hallazgos; revisa el detalle.'
                  : ''}
              </p>
            </Card>

            <RecoveryPlan steps={insights.actionPlan} bank={analysis.bank} />
          </div>

          <TypeBreakdown groups={insights.groups} />

          <ClaimTracker
            analysisId={analysis.id}
            initial={claim}
            title={`${analysis.file_name} · ${analysis.bank ?? 'Banco'}`}
          />

          <div className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-secondary/30 px-4 py-3 text-[11px] leading-relaxed text-muted-foreground">
            <Building2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Regulador: Comisión para el Mercado Financiero (CMF) · cmfchile.cl · 800 700 100.
          </div>
        </TabsContent>

        <TabsContent value="hallazgos">
          {insights.findings.length > 0 ? (
            <FindingsExplorer findings={insights.findings} groups={insights.groups} analysisId={analysis.id} bank={analysis.bank} />
          ) : (
            <div className="flex flex-col items-center rounded-2xl border border-success-200 bg-success-50/60 px-6 py-12 text-center dark:border-success-500/25 dark:bg-success-500/5">
              <CheckCircle2 className="h-8 w-8 text-success-600 dark:text-success-500" aria-hidden="true" />
              <p className="mt-3 font-display text-base font-semibold text-foreground">Sin cobros injustificados</p>
              <p className="mt-1 max-w-md text-sm text-muted-foreground">
                Revisamos {analysis.total_transactions} transacciones y no encontramos duplicados ni irregularidades.
              </p>
            </div>
          )}
        </TabsContent>

        <TabsContent value="movimientos">
          {transactions.length > 0 ? (
            <TransactionsTable transactions={transactions} flaggedIds={flaggedIds} />
          ) : (
            <Card className="p-8 text-center">
              <p className="text-sm text-muted-foreground">No hay movimientos guardados para este análisis.</p>
            </Card>
          )}
        </TabsContent>
      </Tabs>

      {/* Privacidad: un solo mensaje, alineado con /seguridad */}
      <p className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-secondary/30 px-4 py-3 text-[11px] leading-relaxed text-muted-foreground">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success-600 dark:text-success-500" aria-hidden="true" />
        <span>
          Tu cartola se cifra con AES-256-GCM en el navegador antes de subir y el archivo se elimina al terminar el
          análisis. Conservamos solo los resultados.{' '}
          <Link href="/seguridad" className="font-medium text-primary hover:underline">
            Cómo cuidamos tus datos
          </Link>
        </span>
      </p>
      </div>
    </ReportSelectionProvider>
  )
}
