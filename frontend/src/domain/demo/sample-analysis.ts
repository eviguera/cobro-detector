import type { AnalysisRunResponse, DetectedAnomaly, ParsedTransaction } from '@/domain'

/**
 * Fixture 100% sintético del "Análisis de ejemplo".
 *
 * - No contiene nombres, RUT, cuentas, tarjetas ni cartolas reales: banco,
 *   comercios y montos son inventados.
 * - El resultado se entrega precomputado para que el demo sea determinista y
 *   no llame a `analysis-svc`, `/v1/analyze`, Groq, la cola Redis ni consuma
 *   créditos.
 * - Tampoco escribe eventos en `public.events`: el flujo demo no usa
 *   `trackEvent`.
 */

export const SAMPLE_ANALYSIS_ID = 'demo-sample-analysis'
export const SAMPLE_ANALYSIS_BANK = 'Banco Ejemplo'
export const SAMPLE_ANALYSIS_FILENAME = 'cartola-ejemplo-banco-ejemplo.csv'

export const SAMPLE_ANALYSIS_TITLE = 'Análisis de ejemplo — datos sintéticos'
export const SAMPLE_ANALYSIS_DISCLAIMER =
  'Estos hallazgos usan una cartola ficticia de muestra. No se analizó ningún archivo tuyo ni se descontaron créditos.'

const SAMPLE_TRANSACTIONS: readonly ParsedTransaction[] = [
  {
    id: 'demo-tx-01',
    date: '2026-03-01',
    description: 'COMPRA COMERCIO PRUEBA SPA',
    amount: -60000,
    type: 'debit',
  },
  {
    id: 'demo-tx-02',
    date: '2026-03-01',
    description: 'COMISION CREDITO COMERCIO PRUEBA SPA',
    amount: -9000,
    type: 'debit',
  },
  {
    id: 'demo-tx-03',
    date: '2026-03-01',
    description: 'COMISION CREDITO COMERCIO PRUEBA SPA',
    amount: -9000,
    type: 'debit',
  },
  {
    id: 'demo-tx-04',
    date: '2026-03-05',
    description: 'VENTA EN CUOTAS SIN INTERES TIENDA FICTICIA',
    amount: -180000,
    type: 'debit',
  },
  {
    id: 'demo-tx-05',
    date: '2026-03-10',
    description: 'INTERES CORRIENTE TIENDA FICTICIA',
    amount: -27000,
    type: 'debit',
  },
  {
    id: 'demo-tx-06',
    date: '2026-03-12',
    description: 'COMPRA COMERCIO PRUEBA SPA',
    amount: -60000,
    type: 'debit',
  },
  {
    id: 'demo-tx-07',
    date: '2026-03-15',
    description: 'SERVICIO FICTICIO 001',
    amount: -15000,
    type: 'debit',
  },
  {
    id: 'demo-tx-08',
    date: '2026-03-20',
    description: 'ABONO EMPRESA SINTETICA',
    amount: 400000,
    type: 'credit',
  },
  {
    id: 'demo-tx-09',
    date: '2026-03-22',
    description: 'PAGO SERVICIOS BASICOS EJEMPLO',
    amount: -22000,
    type: 'debit',
  },
  {
    id: 'demo-tx-10',
    date: '2026-03-25',
    description: 'TRANSFERENCIA COMERCIO PRUEBA SPA',
    amount: -30000,
    type: 'debit',
  },
]

const SAMPLE_ANOMALIES: readonly DetectedAnomaly[] = [
  {
    type: 'duplicate_commission',
    severity: 'high',
    title: 'Comisión de crédito cobrada dos veces',
    description:
      'Se cobró dos veces la comisión de crédito de la misma operación en Comercio Prueba SpA.',
    detail:
      'Comisión original de $9.000 cobrada el 01/03/2026 y cobro repetido el mismo día por $9.000.',
    recoverableAmount: 9000,
    transactionRefs: ['demo-tx-02', 'demo-tx-03'],
    confidence: 95,
    recommendedAction:
      'Adjunta el comprobante de la compra y solicita el reverso de la comisión repetida.',
  },
  {
    type: 'installment_error',
    severity: 'high',
    title: 'Interés cobrado en cuotas sin interés',
    description:
      'La compra en cuotas sin interés de Tienda Ficticia recibió un cargo de interés corriente.',
    detail:
      'Venta en 6 cuotas sin interés por $180.000 el 05/03/2026; interés corriente de $27.000 el 10/03/2026.',
    recoverableAmount: 27000,
    transactionRefs: ['demo-tx-04', 'demo-tx-05'],
    confidence: 92,
    recommendedAction:
      'Solicita el recálculo de las cuotas y el reverso del interés cobrado.',
  },
  {
    type: 'duplicate_charge',
    severity: 'medium',
    title: 'Cargo duplicado en Comercio Prueba SpA',
    description: 'El mismo cargo aparece dos veces en menos de dos semanas.',
    detail:
      'Dos compras idénticas por $60.000 el 01/03/2026 y el 12/03/2026 en Comercio Prueba SpA.',
    recoverableAmount: 60000,
    transactionRefs: ['demo-tx-01', 'demo-tx-06'],
    confidence: 88,
    recommendedAction:
      'Revisa si hiciste una sola compra ese día y solicita el reverso del cargo duplicado.',
  },
]

const SAMPLE_SUMMARY =
  'Se detectaron 3 hallazgos en una cartola ficticia de Banco Ejemplo: una comisión de crédito cobrada dos veces, intereses en una compra en cuotas sin interés y un cargo duplicado. El monto recuperable de ejemplo es $96.000.'

const SAMPLE_RECOVERABLE_AMOUNT = SAMPLE_ANOMALIES.reduce(
  (sum, anomaly) => sum + anomaly.recoverableAmount,
  0
)

export const SAMPLE_ANALYSIS_RESULT: Readonly<AnalysisRunResponse> = {
  analysisId: SAMPLE_ANALYSIS_ID,
  status: 'completed',
  totalTransactions: SAMPLE_TRANSACTIONS.length,
  anomaliesCount: SAMPLE_ANOMALIES.length,
  recoverableAmount: SAMPLE_RECOVERABLE_AMOUNT,
  summary: SAMPLE_SUMMARY,
  bank: SAMPLE_ANALYSIS_BANK,
  anomalies: SAMPLE_ANOMALIES.map((anomaly) => ({ ...anomaly })),
}

/** Devuelve una copia profunda y determinista del resultado de ejemplo. */
export function buildSampleAnalysisResult(): AnalysisRunResponse {
  return JSON.parse(JSON.stringify(SAMPLE_ANALYSIS_RESULT)) as AnalysisRunResponse
}

/** Devuelve una copia determinista de los movimientos sintéticos. */
export function buildSampleTransactions(): ParsedTransaction[] {
  return SAMPLE_TRANSACTIONS.map((transaction) => ({ ...transaction }))
}

/** Transacciones sintéticas en solo lectura, para previews. */
export const SAMPLE_TRANSACTIONS_PREVIEW: readonly ParsedTransaction[] = SAMPLE_TRANSACTIONS
