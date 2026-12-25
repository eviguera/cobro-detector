'use client'

import Link from 'next/link'
import { ArrowRight, FileText, Info, ShieldCheck, Sparkles, Upload } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { PriorityGauge } from '@/components/analysis/priority-gauge'
import { TransactionsTable } from '@/components/analysis/transactions-table'
import { buildAnalysisInsights } from '@/lib/analysis-insights'
import { formatCLP } from '@/lib/utils'
import {
  SAMPLE_ANALYSIS_DISCLAIMER,
  SAMPLE_ANALYSIS_FILENAME,
  SAMPLE_ANALYSIS_TITLE,
  buildSampleAnalysisResult,
  buildSampleTransactions,
} from '@/domain/demo/sample-analysis'

interface DemoAnalysisViewProps {
  /** Vuelve al estado real de subida y limpia el modo demo. */
  onUploadOwnStatement: () => void
}

const SEVERITY_DOT: Record<string, string> = {
  high: 'bg-danger-500',
  medium: 'bg-warning-500',
  low: 'bg-muted-foreground',
}

const SEVERITY_LABEL: Record<string, string> = {
  high: 'Alta prioridad',
  medium: 'Media prioridad',
  low: 'Baja prioridad',
}

const FINDING_TYPE_LABEL: Record<string, string> = {
  duplicate_commission: 'Comisión duplicada',
  duplicate_charge: 'Cobro duplicado',
  installment_error: 'Error en cuotas',
  unknown_charge: 'Cargo no reconocido',
  incorrect_charge: 'Cobro incorrecto',
}

/**
 * Vista del "Análisis de ejemplo": 100% client-side y determinista.
 * No llama al motor de IA, no toca `analyses` ni `public.events` y no
 * modifica créditos; las acciones que exigen un análisis real se reemplazan
 * por el CTA para subir la propia cartola.
 */
export function DemoAnalysisView({ onUploadOwnStatement }: DemoAnalysisViewProps) {
  const result = buildSampleAnalysisResult()
  const transactions = buildSampleTransactions()
  const insights = buildAnalysisInsights({
    anomalies: result.anomalies,
    totalTransactions: result.totalTransactions,
    recoverableAmount: result.recoverableAmount,
    bank: result.bank,
    hasAiSummary: Boolean(result.summary),
  })
  const flaggedIds = Array.from(
    new Set((result.anomalies ?? []).flatMap((anomaly) => anomaly.transactionRefs ?? []))
  )

  return (
    <div className="animate-fade-in mx-auto max-w-4xl space-y-6">
      <section
        aria-labelledby="demo-analysis-banner-title"
        className="rounded-2xl border-2 border-warning-200 bg-warning-50 p-5 text-warning-700 dark:border-warning-500/40 dark:bg-warning-500/10 dark:text-warning-500 sm:p-6"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 rounded-full border border-warning-200 bg-card px-2.5 py-1 text-2xs font-semibold uppercase tracking-wider text-warning-700 dark:border-warning-500/40 dark:text-warning-500">
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
              Modo demo
            </p>
            <h1
              id="demo-analysis-banner-title"
              className="mt-3 font-display text-2xl font-semibold tracking-tight sm:text-[1.9rem]"
            >
              {SAMPLE_ANALYSIS_TITLE}
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed">{SAMPLE_ANALYSIS_DISCLAIMER}</p>
          </div>
          <button
            type="button"
            onClick={onUploadOwnStatement}
            className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition-all hover:-translate-y-px hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            Subir mi cartola
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </section>

      <div>
        <p className="eyebrow-accent">Resultado de la cartola de ejemplo</p>
        <h2 className="mt-1 font-display text-2xl font-semibold tracking-tight sm:text-[1.8rem]">
          Resumen del análisis de ejemplo
        </h2>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {result.totalTransactions} transacciones sintéticas revisadas · {result.bank} ·{' '}
          {SAMPLE_ANALYSIS_FILENAME}
        </p>
      </div>

      <section
        aria-labelledby="demo-analysis-verdict-title"
        className="relative overflow-hidden rounded-2xl border border-border bg-card p-6 sm:p-7"
      >
        <p id="demo-analysis-verdict-title" className="eyebrow">
          Monto recuperable (ejemplo)
        </p>
        <p className="num-display mt-2 text-[2.35rem] font-semibold leading-none tracking-tight sm:text-[2.7rem]">
          {formatCLP(insights.recoverable)}
        </p>
        <p className="mt-3 max-w-2xl text-[13px] leading-relaxed text-muted-foreground">
          {result.summary}
        </p>

        <div className="mt-6 grid grid-cols-1 gap-4 border-t border-border/60 pt-4 sm:grid-cols-3">
          <div>
            <p className="eyebrow">Transacciones sintéticas</p>
            <p className="num mt-1 text-lg font-semibold">{result.totalTransactions}</p>
          </div>
          <div>
            <p className="eyebrow">Hallazgos de ejemplo</p>
            <p className="num mt-1 text-lg font-semibold text-danger-600 dark:text-danger-500">
              {insights.counts.total}
            </p>
          </div>
          <div>
            <p className="eyebrow">Créditos consumidos</p>
            <p className="mt-1 text-sm font-semibold text-success-600 dark:text-success-500">0</p>
          </div>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card className="p-5 sm:p-6">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2 className="text-lg font-semibold tracking-tight">Hallazgos sintéticos</h2>
          </div>
          <ul className="mt-4 space-y-4">
            {(result.anomalies ?? []).map((anomaly) => (
              <li key={`${anomaly.type}-${anomaly.title}`} className="rounded-xl border border-border bg-secondary/20 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${SEVERITY_DOT[anomaly.severity] ?? 'bg-muted-foreground'}`}
                        aria-hidden="true"
                      />
                      {SEVERITY_LABEL[anomaly.severity] ?? anomaly.severity} ·{' '}
                      {FINDING_TYPE_LABEL[anomaly.type] ?? anomaly.type}
                    </p>
                    <p className="mt-1 text-sm font-semibold text-foreground">{anomaly.title}</p>
                  </div>
                  <p className="num shrink-0 text-sm font-semibold text-foreground">
                    {formatCLP(anomaly.recoverableAmount)}
                  </p>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{anomaly.description}</p>
                {anomaly.detail ? (
                  <p className="mt-2 rounded-lg bg-card px-3 py-2 font-mono text-[11px] leading-relaxed text-muted-foreground">
                    {anomaly.detail}
                  </p>
                ) : null}
                {typeof anomaly.confidence === 'number' ? (
                  <p className="mt-2 text-2xs text-muted-foreground">
                    Confianza del hallazgo: {anomaly.confidence}% · Transacciones vinculadas:{' '}
                    {anomaly.transactionRefs.join(', ')}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>

        <div className="space-y-4">
          <Card className="p-5 sm:p-6">
            <PriorityGauge
              confidence={insights.confidence}
              confidenceLabel={insights.confidenceLabel}
              priority={insights.priority}
            />
            <p className="mt-4 text-xs leading-relaxed text-muted-foreground">{insights.priorityReason}</p>
          </Card>

          <Card className="p-5 sm:p-6">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <ShieldCheck className="h-4 w-4 text-success-600 dark:text-success-500" aria-hidden="true" />
              ¿Qué puedo hacer con esto?
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              La descarga de la carta de reclamo, el seguimiento y el detalle por análisis están
              disponibles cuando subes tu propia cartola. Este ejemplo no crea un análisis en tu
              historial ni descuenta créditos.
            </p>
            <button
              type="button"
              onClick={onUploadOwnStatement}
              className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm transition-all hover:-translate-y-px hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              Subir mi cartola
            </button>
            <Link
              href="/precios"
              className="mt-3 flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              Ver planes y precios
            </Link>
          </Card>
        </div>
      </div>

      <Card className="p-5 sm:p-6">
        <h2 className="text-lg font-semibold tracking-tight">Cartola sintética de ejemplo</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Movimientos inventados usados para generar este resultado. Ninguno corresponde a una
          persona, cuenta o cartola real.
        </p>
      </Card>

      <TransactionsTable transactions={transactions} flaggedIds={flaggedIds} />
    </div>
  )
}
