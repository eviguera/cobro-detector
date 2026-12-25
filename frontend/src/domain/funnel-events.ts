import catalog from './funnel-events.catalog.json'

/**
 * Catálogo canónico del embudo de producto (tabla pública `events`).
 *
 * Fuente única para:
 * - nombres de eventos que el frontend puede emitir,
 * - propiedades permitidas por evento (whitelist; el resto se descarta),
 * - claves nunca permitidas (PII / datos de cartola),
 * - pasos KPI que solo puede confirmar el backend (worker / webhook).
 *
 * El esquema real de `public.events` (verificado en
 * `frontend/supabase/schema.sql` y `supabase/migrations/20261119000000_reconcile_product_events.sql`)
 * es:
 *   id UUID PK, user_id UUID FK profiles(id) ON DELETE SET NULL,
 *   event_type TEXT NOT NULL, metadata JSONB DEFAULT '{}', created_at TIMESTAMPTZ DEFAULT now()
 * No hay CHECK constraint ni enum sobre `event_type`.
 */

export type FunnelKpiEvent =
  | 'signup'
  | 'upload'
  | 'analysis_started'
  | 'analysis_completed'
  | 'analysis_failed'
  | 'report_viewed'
  | 'report_downloaded'
  | 'claim_letter_generated'
  | 'payment_succeeded'
  | 'credits_purchased'
  | 'claim_marked'

export type StatementFormat = 'pdf' | 'csv' | 'xlsx' | 'xls' | 'other'
export type AnalysisPlan = 'credits' | 'platino'
export type ReportFormat = 'pdf' | 'docx' | 'html'
export type ClaimStatus = 'draft' | 'sent' | 'responded' | 'escalated'

export interface FrontendEventPayloads {
  signup: { method: 'email'; email_confirmation_pending?: boolean }
  upload: { analysis_id: string; format: StatementFormat; plan: AnalysisPlan }
  analysis_started: { analysis_id: string; format: StatementFormat; plan: AnalysisPlan }
  report_viewed: { analysis_id: string }
  report_downloaded: { analysis_id: string; format: ReportFormat }
  claim_letter_generated: { analysis_id: string; format: ReportFormat; findings: number }
  claim_marked: { analysis_id: string; status: ClaimStatus }
  report_shared: { analysis_id: string; method: 'native' | 'clipboard' }
  payment_initiated: { plan: string; amount_clp: number }
}

export type FrontendEventName = keyof FrontendEventPayloads

export interface FrontendEventDefinition {
  kpi: FunnelKpiEvent | null
  mode: 'action' | 'view'
  properties: readonly string[]
  when?: string
}

export interface BackendConfirmedKpiDefinition {
  owner: string
  source: string
}

/** Tabla canónica de eventos. Nunca escribir en la vista `product_events`. */
export const EVENTS_TABLE = catalog.eventsTable as 'events'

/** Columnas reales de `public.events` en origin/main. */
export const EVENTS_COLUMNS = catalog.eventsColumns as readonly string[]

/** Columnas que el helper inserta (el resto tienen default/PK). */
export const EVENTS_INSERT_COLUMNS = catalog.insertColumns as readonly string[]

/** Los 11 pasos críticos del funnel (KPI 2 del PLAN 5.1). */
export const FUNNEL_KPI_EVENTS = catalog.kpiEvents as readonly FunnelKpiEvent[]

export const FRONTEND_EVENT_CATALOG = catalog.frontendEvents as unknown as Record<
  FrontendEventName,
  FrontendEventDefinition
>

export const BACKEND_CONFIRMED_KPI_EVENTS = catalog.backendConfirmedKpiEvents as unknown as Record<
  FunnelKpiEvent,
  BackendConfirmedKpiDefinition
>

export const LEGACY_EVENT_ALIASES = catalog.legacyAliases as Record<string, FunnelKpiEvent>

export const FORBIDDEN_PROPERTY_KEYS = catalog.forbiddenPropertyKeys as readonly string[]

/** Pasos KPI que el frontend sí puede emitir con verdad de la acción del usuario. */
export const FRONTEND_KPI_EVENTS = FUNNEL_KPI_EVENTS.filter((event) =>
  Object.prototype.hasOwnProperty.call(FRONTEND_EVENT_CATALOG, event)
)

/** Pasos KPI que requieren confirmación del backend (no se emiten desde el browser). */
export const BACKEND_ONLY_KPI_EVENTS = FUNNEL_KPI_EVENTS.filter(
  (event) => !Object.prototype.hasOwnProperty.call(FRONTEND_EVENT_CATALOG, event)
)

export function isFrontendEventName(value: string): value is FrontendEventName {
  return Object.prototype.hasOwnProperty.call(FRONTEND_EVENT_CATALOG, value)
}

export function getEventProperties(eventName: FrontendEventName): readonly string[] {
  return FRONTEND_EVENT_CATALOG[eventName].properties
}

/**
 * Descarta cualquier propiedad fuera de la whitelist del evento y cualquier
 * valor no primitivo. Es defensa en runtime además del tipo de TypeScript:
 * nunca se envía PII, texto de cartola ni objetos anidados a `events`.
 */
export function sanitizeEventProperties(
  eventName: string,
  properties?: Record<string, unknown> | null
): Record<string, unknown> {
  if (!isFrontendEventName(eventName) || !properties) return {}

  const allowed = new Set<string>(FRONTEND_EVENT_CATALOG[eventName].properties)
  const forbidden = new Set<string>(FORBIDDEN_PROPERTY_KEYS)
  const safe: Record<string, unknown> = {}

  for (const [key, value] of Object.entries(properties)) {
    if (!allowed.has(key) || forbidden.has(key)) continue
    if (value === null || typeof value === 'boolean') {
      safe[key] = value
    } else if (typeof value === 'number') {
      if (Number.isFinite(value)) safe[key] = value
    } else if (typeof value === 'string') {
      // Los strings permitidos son enums cortos (p.ej. 'pdf', 'sent').
      safe[key] = value.slice(0, 120)
    }
  }

  return safe
}

export interface FunnelEventRow {
  user_id: string
  event_type: FrontendEventName
  metadata: Record<string, unknown>
}

/** Construye la fila exacta que se inserta en `public.events`. */
export function buildEventRow<E extends FrontendEventName>(
  userId: string,
  eventType: E,
  metadata?: FrontendEventPayloads[E]
): FunnelEventRow {
  return {
    user_id: userId,
    event_type: eventType,
    metadata: sanitizeEventProperties(eventType, metadata as Record<string, unknown> | undefined),
  }
}

/** Normaliza el formato de la cartola sin exponer el nombre del archivo. */
export function statementFormatFromFile(file: {
  name?: string | null
  type?: string | null
}): StatementFormat {
  const name = (file.name ?? '').toLowerCase()
  if (name.endsWith('.pdf')) return 'pdf'
  if (name.endsWith('.csv')) return 'csv'
  if (name.endsWith('.xlsx')) return 'xlsx'
  if (name.endsWith('.xls')) return 'xls'

  const type = (file.type ?? '').toLowerCase()
  if (type.includes('pdf')) return 'pdf'
  if (type.includes('csv')) return 'csv'
  if (type.includes('spreadsheetml')) return 'xlsx'
  if (type.includes('excel')) return 'xls'
  return 'other'
}
