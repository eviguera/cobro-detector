import {
  BACKEND_ONLY_KPI_EVENTS,
  BACKEND_CONFIRMED_KPI_EVENTS,
  EVENTS_COLUMNS,
  EVENTS_INSERT_COLUMNS,
  EVENTS_TABLE,
  FORBIDDEN_PROPERTY_KEYS,
  FRONTEND_EVENT_CATALOG,
  FRONTEND_KPI_EVENTS,
  FUNNEL_KPI_EVENTS,
  LEGACY_EVENT_ALIASES,
  buildEventRow,
  isFrontendEventName,
  sanitizeEventProperties,
  statementFormatFromFile,
} from './funnel-events'

describe('catálogo canónico del funnel (events)', () => {
  it('define exactamente los 11 pasos KPI del Plan 5.1', () => {
    expect(FUNNEL_KPI_EVENTS).toEqual([
      'signup',
      'upload',
      'analysis_started',
      'analysis_completed',
      'analysis_failed',
      'report_viewed',
      'report_downloaded',
      'claim_letter_generated',
      'payment_succeeded',
      'credits_purchased',
      'claim_marked',
    ])
    expect(FUNNEL_KPI_EVENTS).toHaveLength(11)
  })

  it('reparte 7 KPIs emitibles desde frontend y 4 solo confirmables por backend', () => {
    expect(FRONTEND_KPI_EVENTS).toEqual([
      'signup',
      'upload',
      'analysis_started',
      'report_viewed',
      'report_downloaded',
      'claim_letter_generated',
      'claim_marked',
    ])
    expect(BACKEND_ONLY_KPI_EVENTS).toEqual([
      'analysis_completed',
      'analysis_failed',
      'payment_succeeded',
      'credits_purchased',
    ])
    expect(Object.keys(BACKEND_CONFIRMED_KPI_EVENTS).sort()).toEqual(
      [...BACKEND_ONLY_KPI_EVENTS].sort()
    )
  })

  it('usa la tabla events y sus 5 columnas reales (sin CHECK/enum de nombres)', () => {
    expect(EVENTS_TABLE).toBe('events')
    expect(EVENTS_COLUMNS).toEqual(['id', 'user_id', 'event_type', 'metadata', 'created_at'])
    expect(EVENTS_INSERT_COLUMNS).toEqual(['user_id', 'event_type', 'metadata'])
  })

  it('mapea nombres legacy a nombres canónicos', () => {
    expect(LEGACY_EVENT_ALIASES.claim_status_changed).toBe('claim_marked')
    expect(LEGACY_EVENT_ALIASES.payment_success).toBe('payment_succeeded')
    expect(LEGACY_EVENT_ALIASES.credit_purchased).toBe('credits_purchased')
  })

  it('rechaza eventos backend-only como eventos de frontend', () => {
    expect(isFrontendEventName('report_downloaded')).toBe(true)
    expect(isFrontendEventName('analysis_completed')).toBe(false)
    expect(isFrontendEventName('payment_succeeded')).toBe(false)
    expect(isFrontendEventName('credits_purchased')).toBe(false)
    expect(isFrontendEventName('claim_status_changed')).toBe(false)
  })

  it('declara las propiedades permitidas por evento sin datos sensibles', () => {
    expect(FRONTEND_EVENT_CATALOG.upload.properties).toEqual(['analysis_id', 'format', 'plan'])
    expect(FRONTEND_EVENT_CATALOG.report_downloaded.properties).toEqual(['analysis_id', 'format'])
    expect(FRONTEND_EVENT_CATALOG.claim_letter_generated.properties).toEqual([
      'analysis_id',
      'format',
      'findings',
    ])
    expect(FRONTEND_EVENT_CATALOG.claim_marked.properties).toEqual(['analysis_id', 'status'])
    expect(FRONTEND_EVENT_CATALOG.report_viewed.properties).toEqual(['analysis_id'])

    for (const definition of Object.values(FRONTEND_EVENT_CATALOG)) {
      for (const prop of definition.properties) {
        expect(FORBIDDEN_PROPERTY_KEYS).not.toContain(prop)
      }
    }
  })
})

describe('sanitizeEventProperties', () => {
  it('deja pasar solo propiedades de la whitelist', () => {
    expect(
      sanitizeEventProperties('report_downloaded', {
        analysis_id: 'a1',
        format: 'pdf',
        // Propiedades prohibidas / no declaradas (simulan PII o datos de cartola):
        full_name: 'Ana Pérez',
        rut: '12.345.678-9',
        email: 'ana@example.cl',
        account_number: '000123456',
        statement_text: 'compra supermercado',
        transactions: [{ amount: 1000 }],
      })
    ).toEqual({ analysis_id: 'a1', format: 'pdf' })
  })

  it('descarta objetos, arrays y no finitos; trunca strings largos', () => {
    expect(
      sanitizeEventProperties('claim_marked', {
        analysis_id: 'a1',
        status: 'sent',
        extra: { nested: true },
      })
    ).toEqual({ analysis_id: 'a1', status: 'sent' })
    expect(
      sanitizeEventProperties('payment_initiated', { plan: 'x'.repeat(300), amount_clp: Infinity })
    ).toEqual({ plan: 'x'.repeat(120) })
  })

  it('devuelve {} para eventos fuera del catálogo o sin propiedades', () => {
    expect(sanitizeEventProperties('analysis_completed', { analysis_id: 'a1' })).toEqual({})
    expect(sanitizeEventProperties('nope', { foo: 'bar' })).toEqual({})
    expect(sanitizeEventProperties('report_viewed', null)).toEqual({})
  })
})

describe('buildEventRow', () => {
  it('construye la fila exacta de public.events con user_id explícito', () => {
    const row = buildEventRow('11111111-1111-1111-1111-111111111111', 'upload', {
      analysis_id: 'a1',
      format: 'csv',
      plan: 'credits',
    })
    expect(row).toEqual({
      user_id: '11111111-1111-1111-1111-111111111111',
      event_type: 'upload',
      metadata: { analysis_id: 'a1', format: 'csv', plan: 'credits' },
    })
    expect(Object.keys(row)).toEqual(['user_id', 'event_type', 'metadata'])
  })
})

describe('statementFormatFromFile', () => {
  it('normaliza por extensión o MIME sin exponer el nombre del archivo', () => {
    expect(statementFormatFromFile({ name: 'cartola.pdf', type: 'application/pdf' })).toBe('pdf')
    expect(statementFormatFromFile({ name: 'cartola.CSV', type: 'text/csv' })).toBe('csv')
    expect(statementFormatFromFile({ name: 'cartola.xlsx', type: '' })).toBe('xlsx')
    expect(statementFormatFromFile({ name: 'cartola.xls', type: '' })).toBe('xls')
    expect(
      statementFormatFromFile({
        name: 'sin-extension',
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
    ).toBe('xlsx')
    expect(statementFormatFromFile({ name: 'desconocido.bin', type: 'application/octet-stream' })).toBe('other')
  })
})
