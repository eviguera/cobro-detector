import { describe, it, expect } from 'vitest'
import {
  computeNorthStarMetrics,
  UNKNOWN_BANK,
  type NorthStarAnalysisInput,
  type NorthStarEventInput,
} from './north-star.js'

function analysis(overrides: Partial<NorthStarAnalysisInput> = {}): NorthStarAnalysisInput {
  return {
    id: 'a-1',
    user_id: 'user-a',
    status: 'completed',
    bank: 'Banco de Chile',
    recoverable_amount: 10000,
    ...overrides,
  }
}

function event(overrides: Partial<NorthStarEventInput> = {}): NorthStarEventInput {
  return {
    user_id: 'user-a',
    event_type: 'report_downloaded',
    metadata: { analysis_id: 'a-1', format: 'pdf' },
    created_at: '2026-05-10T12:00:00+00:00',
    ...overrides,
  }
}

describe('computeNorthStarMetrics', () => {
  it('devuelve estructura vacía cuando no hay datos', () => {
    expect(computeNorthStarMetrics([], [])).toEqual({
      currency: 'CLP',
      monthBasis: 'first_action_at_utc',
      totalAmount: 0,
      totalAnalyses: 0,
      byMonth: [],
      byMonthAndBank: [],
    })
  })

  it('suma recoverable_amount por mes y banco solo para status elegibles', () => {
    const analyses = [
      analysis({ id: 'a1', status: 'completed', bank: 'BCI', recoverable_amount: 10000 }),
      analysis({ id: 'a2', status: 'awaiting_payment', bank: 'BCI', recoverable_amount: 25000 }),
      analysis({ id: 'a3', status: 'completed', bank: 'Santander', recoverable_amount: 7000 }),
      analysis({ id: 'a4', status: 'processing', bank: 'BCI', recoverable_amount: 99999 }),
      analysis({ id: 'a5', status: 'error', bank: 'BCI', recoverable_amount: 99999 }),
      analysis({ id: 'a6', status: 'pending', bank: 'BCI', recoverable_amount: 99999 }),
    ]
    const events = [
      event({ metadata: { analysis_id: 'a1' }, created_at: '2026-03-02T10:00:00Z' }),
      event({ metadata: { analysis_id: 'a2' }, created_at: '2026-03-15T10:00:00Z' }),
      event({ metadata: { analysis_id: 'a3' }, created_at: '2026-04-01T10:00:00Z' }),
      event({ metadata: { analysis_id: 'a4' }, created_at: '2026-03-10T10:00:00Z' }),
      event({ metadata: { analysis_id: 'a5' }, created_at: '2026-03-10T10:00:00Z' }),
      event({ metadata: { analysis_id: 'a6' }, created_at: '2026-03-10T10:00:00Z' }),
    ]

    const result = computeNorthStarMetrics(analyses, events)

    expect(result.totalAmount).toBe(42000)
    expect(result.totalAnalyses).toBe(3)
    expect(result.byMonth).toEqual([
      { month: '2026-03', amount: 35000, analysesCount: 2 },
      { month: '2026-04', amount: 7000, analysesCount: 1 },
    ])
    expect(result.byMonthAndBank).toEqual([
      { month: '2026-03', bank: 'BCI', amount: 35000, analysesCount: 2 },
      { month: '2026-04', bank: 'Santander', amount: 7000, analysesCount: 1 },
    ])
  })

  it('excluye análisis sin eventos y análisis con eventos de otro tipo', () => {
    const analyses = [
      analysis({ id: 'sin-eventos', recoverable_amount: 50000 }),
      analysis({ id: 'otro-tipo', recoverable_amount: 60000 }),
      analysis({ id: 'mixto', recoverable_amount: 8000 }),
    ]
    const events = [
      event({ metadata: { analysis_id: 'otro-tipo' }, event_type: 'report_viewed' }),
      event({ metadata: { analysis_id: 'otro-tipo' }, event_type: 'analysis_completed' }),
      event({ metadata: { analysis_id: 'otro-tipo' }, event_type: 'payment_succeeded' }),
      event({ metadata: { analysis_id: 'otro-tipo' }, event_type: 'claim_status_changed' }),
      // En 'mixto' hay un evento no válido antes y uno válido después: cuenta por el válido.
      event({ metadata: { analysis_id: 'mixto' }, event_type: 'report_viewed', created_at: '2026-05-01T10:00:00Z' }),
      event({ metadata: { analysis_id: 'mixto' }, event_type: 'claim_marked', created_at: '2026-05-08T10:00:00Z' }),
    ]

    const result = computeNorthStarMetrics(analyses, events)

    expect(result.totalAmount).toBe(8000)
    expect(result.totalAnalyses).toBe(1)
    expect(result.byMonthAndBank).toEqual([
      { month: '2026-05', bank: 'Banco de Chile', amount: 8000, analysesCount: 1 },
    ])
  })

  it('reconoce exactamente los 3 tipos de evento de acción definidos', () => {
    const analyses = [
      analysis({ id: 'dl', recoverable_amount: 100 }),
      analysis({ id: 'letter', recoverable_amount: 200 }),
      analysis({ id: 'claim', recoverable_amount: 300 }),
    ]
    const events = [
      event({ metadata: { analysis_id: 'dl' }, event_type: 'report_downloaded' }),
      event({ metadata: { analysis_id: 'letter' }, event_type: 'claim_letter_generated' }),
      event({ metadata: { analysis_id: 'claim' }, event_type: 'claim_marked' }),
    ]

    const result = computeNorthStarMetrics(analyses, events)

    expect(result.totalAmount).toBe(600)
    expect(result.totalAnalyses).toBe(3)
  })

  it('deduplica múltiples eventos del mismo análisis (neto) en el mes de su primera acción', () => {
    const analyses = [analysis({ id: 'a1', recoverable_amount: 15000 })]
    const events = [
      // Llegan desordenados: el primero cronológicamente es 2026-01-20 (no el primero del array).
      event({ event_type: 'claim_marked', metadata: { analysis_id: 'a1' }, created_at: '2026-02-05T10:00:00Z' }),
      event({ event_type: 'report_downloaded', metadata: { analysis_id: 'a1' }, created_at: '2026-01-20T09:00:00Z' }),
      event({ event_type: 'claim_letter_generated', metadata: { analysis_id: 'a1' }, created_at: '2026-01-21T09:00:00Z' }),
      event({ event_type: 'report_downloaded', metadata: { analysis_id: 'a1' }, created_at: '2026-03-01T09:00:00Z' }),
    ]

    const result = computeNorthStarMetrics(analyses, events)

    expect(result.totalAmount).toBe(15000)
    expect(result.totalAnalyses).toBe(1)
    expect(result.byMonth).toEqual([{ month: '2026-01', amount: 15000, analysesCount: 1 }])
    expect(result.byMonthAndBank).toEqual([
      { month: '2026-01', bank: 'Banco de Chile', amount: 15000, analysesCount: 1 },
    ])
  })

  it('agrupa por mes de la acción en UTC y no por mes de creación del análisis ni TZ local', () => {
    const analyses = [analysis({ id: 'a1', bank: 'Banco Estado', recoverable_amount: 12345 })]
    const events = [
      // 31 ene 23:30 en Chile (-03:00) = 1 feb 02:30 UTC -> mes 2026-02.
      event({ metadata: { analysis_id: 'a1' }, created_at: '2026-01-31T23:30:00-03:00' }),
    ]

    const result = computeNorthStarMetrics(analyses, events)

    expect(result.byMonth).toEqual([{ month: '2026-02', amount: 12345, analysesCount: 1 }])
  })

  it('interpreta timestamps sin offset como UTC (independiente de TZ del proceso)', () => {
    const prevTz = process.env.TZ
    process.env.TZ = 'America/Santiago'
    try {
      const result = computeNorthStarMetrics(
        [analysis({ id: 'a1', recoverable_amount: 500 })],
        [event({ metadata: { analysis_id: 'a1' }, created_at: '2026-03-01T00:30:00' })],
      )
      expect(result.byMonth).toEqual([{ month: '2026-03', amount: 500, analysesCount: 1 }])
    } finally {
      if (prevTz === undefined) delete process.env.TZ
      else process.env.TZ = prevTz
    }
  })

  it('separa análisis de otro banco y normaliza banco null/vacío', () => {
    const analyses = [
      analysis({ id: 'b1', bank: 'Falabella', recoverable_amount: 1000 }),
      analysis({ id: 'b2', bank: 'BCI', recoverable_amount: 2000 }),
      analysis({ id: 'b3', bank: null, recoverable_amount: 3000 }),
      analysis({ id: 'b4', bank: '   ', recoverable_amount: 4000 }),
      analysis({ id: 'b5', bank: '  BCI ', recoverable_amount: 500 }),
    ]
    const events = analyses.map((a) => event({ metadata: { analysis_id: a.id } }))

    const result = computeNorthStarMetrics(analyses, events)

    expect(result.byMonthAndBank).toEqual([
      { month: '2026-05', bank: 'BCI', amount: 2500, analysesCount: 2 },
      { month: '2026-05', bank: UNKNOWN_BANK, amount: 7000, analysesCount: 2 },
      { month: '2026-05', bank: 'Falabella', amount: 1000, analysesCount: 1 },
    ])
    expect(result.byMonth).toEqual([{ month: '2026-05', amount: 10500, analysesCount: 5 }])
  })

  it('NO cuenta eventos de otro usuario que apunten al analysis_id ajeno (anti-spoofing cross-tenant)', () => {
    const analyses = [
      analysis({ id: 'analisis-de-A', user_id: 'user-A', recoverable_amount: 100000 }),
      analysis({ id: 'analisis-de-B', user_id: 'user-B', recoverable_amount: 2000 }),
    ]
    const events = [
      // user-B intenta inflar el North-star apuntando al analysis_id de user-A.
      event({
        user_id: 'user-B',
        metadata: { analysis_id: 'analisis-de-A' },
        created_at: '2026-05-01T10:00:00Z',
      }),
      // user-A tiene su propio evento legítimo sobre su análisis.
      event({
        user_id: 'user-A',
        metadata: { analysis_id: 'analisis-de-A' },
        created_at: '2026-05-02T10:00:00Z',
      }),
      // Evento sin user_id (p. ej. ON DELETE SET NULL) no se puede atribuir de forma segura.
      event({
        user_id: null,
        metadata: { analysis_id: 'analisis-de-B' },
        created_at: '2026-05-03T10:00:00Z',
      }),
    ]

    const result = computeNorthStarMetrics(analyses, events)

    expect(result.totalAmount).toBe(100000)
    expect(result.totalAnalyses).toBe(1)
    // La fecha de primera acción válida es la del evento de A (02), no el spoof de B (01).
    expect(result.byMonth).toEqual([{ month: '2026-05', amount: 100000, analysesCount: 1 }])
  })

  it('ignora metadata nula, analysis_id inválido o análisis inexistente sin lanzar', () => {
    const analyses = [analysis({ id: 'a1', recoverable_amount: 1000 })]
    const events: NorthStarEventInput[] = [
      event({ metadata: null }),
      event({ metadata: undefined }),
      event({ metadata: [] as unknown as Record<string, unknown> }),
      event({ metadata: {} }),
      event({ metadata: { analysis_id: null } }),
      event({ metadata: { analysis_id: 123 } }),
      event({ metadata: { analysis_id: '' } }),
      event({ metadata: { analysis_id: 'no-existe' } }),
      event({ metadata: { analysis_id: 'a1' }, created_at: null }),
      event({ metadata: { analysis_id: 'a1' }, created_at: 'fecha-invalida' }),
    ]

    expect(computeNorthStarMetrics(analyses, events)).toEqual({
      currency: 'CLP',
      monthBasis: 'first_action_at_utc',
      totalAmount: 0,
      totalAnalyses: 0,
      byMonth: [],
      byMonthAndBank: [],
    })
  })

  it('coerciona recoverable_amount string/null y acepta alias amount_recoverable', () => {
    const analyses = [
      analysis({ id: 'n1', recoverable_amount: '15000', bank: 'B' }),
      analysis({ id: 'n2', recoverable_amount: null, bank: 'B' }),
      analysis({ id: 'n3', recoverable_amount: undefined, amount_recoverable: 500, bank: 'B' }),
      analysis({ id: 'n4', recoverable_amount: Number.NaN, bank: 'B' }),
    ]
    const events = analyses.map((a) => event({ metadata: { analysis_id: a.id } }))

    const result = computeNorthStarMetrics(analyses, events)

    expect(result.totalAmount).toBe(15500)
    expect(result.totalAnalyses).toBe(4)
  })

  it('ordena byMonth y byMonthAndBank ascendentemente aunque la entrada venga desordenada', () => {
    const analyses = [
      analysis({ id: '1', bank: 'Zeta', recoverable_amount: 1 }),
      analysis({ id: '2', bank: 'Alfa', recoverable_amount: 2 }),
      analysis({ id: '3', bank: 'Beta', recoverable_amount: 3 }),
    ]
    const events = [
      event({ metadata: { analysis_id: '1' }, created_at: '2026-12-05T00:00:00Z' }),
      event({ metadata: { analysis_id: '2' }, created_at: '2026-11-05T00:00:00Z' }),
      event({ metadata: { analysis_id: '3' }, created_at: '2026-12-06T00:00:00Z' }),
    ]

    const result = computeNorthStarMetrics(analyses, events)

    expect(result.byMonth.map((b) => b.month)).toEqual(['2026-11', '2026-12'])
    expect(result.byMonthAndBank.map((b) => `${b.month}|${b.bank}`)).toEqual([
      '2026-11|Alfa',
      '2026-12|Beta',
      '2026-12|Zeta',
    ])
  })
})
