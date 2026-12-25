import { buildAnalysisInsights } from '@/lib/analysis-insights'
import {
  SAMPLE_ANALYSIS_BANK,
  SAMPLE_ANALYSIS_DISCLAIMER,
  SAMPLE_ANALYSIS_FILENAME,
  SAMPLE_ANALYSIS_ID,
  SAMPLE_ANALYSIS_TITLE,
  buildSampleAnalysisResult,
  buildSampleTransactions,
} from './sample-analysis'

describe('fixture de análisis de ejemplo', () => {
  it('es determinista: dos builds producen el mismo resultado y no comparten referencia', () => {
    const first = buildSampleAnalysisResult()
    const second = buildSampleAnalysisResult()
    expect(first).toEqual(second)
    expect(first).not.toBe(second)
    expect(first.anomalies).not.toBe(second.anomalies)

    const tx1 = buildSampleTransactions()
    const tx2 = buildSampleTransactions()
    expect(tx1).toEqual(tx2)
    expect(tx1).not.toBe(tx2)
  })

  it('usa datos 100% sintéticos sin PII ni marcas/formatos reales', () => {
    const payload = JSON.stringify({
      result: buildSampleAnalysisResult(),
      transactions: buildSampleTransactions(),
    })

    expect(SAMPLE_ANALYSIS_BANK).toBe('Banco Ejemplo')
    expect(SAMPLE_ANALYSIS_FILENAME).toContain('banco-ejemplo')
    expect(SAMPLE_ANALYSIS_ID).toBe('demo-sample-analysis')
    expect(payload).not.toMatch(/@/)
    expect(payload).not.toMatch(/https?:\/\//)
    // RUT chileno con puntos o sin puntos
    expect(payload).not.toMatch(/\b\d{1,2}\.\d{3}\.\d{3}-[\dkK]\b/)
    expect(payload).not.toMatch(/\b\d{7,8}-[\dkK]\b/)
    // Nombres de bancos reales no aparecen en el fixture
    expect(payload).not.toMatch(/Santander|Banco de Chile|BancoEstado|BCI|Itaú|Scotiabank|Falabella|Ripley/i)
  })

  it('tiene hallazgos consistentes y referencias a transacciones sintéticas existentes', () => {
    const result = buildSampleAnalysisResult()
    const transactions = buildSampleTransactions()
    const ids = new Set(transactions.map((tx) => tx.id))

    expect(result.totalTransactions).toBe(transactions.length)
    expect(result.anomaliesCount).toBe(3)
    expect(result.anomalies).toHaveLength(3)
    expect(result.recoverableAmount).toBe(96000)
    expect(result.bank).toBe('Banco Ejemplo')

    const sum = (result.anomalies ?? []).reduce((total, anomaly) => total + anomaly.recoverableAmount, 0)
    expect(sum).toBe(result.recoverableAmount)

    for (const anomaly of result.anomalies ?? []) {
      expect(anomaly.transactionRefs.length).toBeGreaterThan(0)
      for (const ref of anomaly.transactionRefs) {
        expect(ids.has(ref)).toBe(true)
        expect(ref.startsWith('demo-tx-')).toBe(true)
      }
    }
  })

  it('alimenta buildAnalysisInsights con el resumen real', () => {
    const result = buildSampleAnalysisResult()
    const insights = buildAnalysisInsights({
      anomalies: result.anomalies,
      totalTransactions: result.totalTransactions,
      recoverableAmount: result.recoverableAmount,
      bank: result.bank,
      hasAiSummary: Boolean(result.summary),
    })

    expect(insights.counts.total).toBe(3)
    expect(insights.counts.high).toBe(2)
    expect(insights.counts.medium).toBe(1)
    expect(insights.recoverable).toBe(96000)
    expect(insights.priority).toBe('alta')
    expect(insights.groups.map((group) => group.type)).toEqual(
      expect.arrayContaining(['duplicate_commission', 'installment_error', 'duplicate_charge'])
    )
  })

  it('declara explícitamente que es un ejemplo con datos sintéticos', () => {
    expect(SAMPLE_ANALYSIS_TITLE).toBe('Análisis de ejemplo — datos sintéticos')
    expect(SAMPLE_ANALYSIS_DISCLAIMER).toBe(
      'Estos hallazgos usan una cartola ficticia de muestra. No se analizó ningún archivo tuyo ni se descontaron créditos.'
    )
  })
})
