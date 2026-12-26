/**
 * North-star (Item 27): Monto recuperable neto llevado a acción por mes.
 *
 * Definición operativa:
 * - Análisis elegible: `analyses.status` IN ('completed', 'awaiting_payment').
 * - Acción válida: fila de `events` con `event_type` IN
 *   ('report_downloaded', 'claim_letter_generated', 'claim_marked'),
 *   `metadata.analysis_id` apuntando a un análisis elegible y
 *   `events.user_id` igual al `user_id` dueño del análisis.
 * - "Neto" (deduplicación): cada análisis aporta su `recoverable_amount` (CLP)
 *   UNA sola vez, en el mes UTC de su PRIMER evento de acción válido. Descargas
 *   repetidas, cartas adicionales o reclamos marcados varias veces no multiplican
 *   el monto ni lo duplican entre meses.
 * - Mes de agrupación: mes UTC (`YYYY-MM`) de la primera acción válida
 *   (`events.created_at`), no de `analyses.created_at`, para medir cuándo se
 *   materializó la acción del usuario y no reescribir meses históricos.
 * - Banco: `analyses.bank` normalizado con trim; null o vacío se agrupa en
 *   `UNKNOWN_BANK`.
 */

export const NORTH_STAR_ELIGIBLE_STATUSES = ['completed', 'awaiting_payment'] as const

export const NORTH_STAR_ACTION_EVENT_TYPES = [
  'report_downloaded',
  'claim_letter_generated',
  'claim_marked',
] as const

export const UNKNOWN_BANK = 'Desconocido'

export interface NorthStarAnalysisInput {
  id: string
  user_id: string | null
  status: string | null
  bank?: string | null
  recoverable_amount?: number | string | null
  /** Alias usado en algunos contratos; la columna real en DB es recoverable_amount. */
  amount_recoverable?: number | string | null
}

export interface NorthStarEventInput {
  user_id: string | null
  event_type: string
  metadata?: Record<string, unknown> | null
  created_at?: string | null
}

export interface NorthStarMonthBucket {
  /** Mes UTC YYYY-MM de la primera acción válida. */
  month: string
  /** Monto recuperable en CLP deduplicado por análisis. */
  amount: number
  /** Cantidad de análisis distintos llevados a acción en ese mes. */
  analysesCount: number
}

export interface NorthStarMonthBankBucket extends NorthStarMonthBucket {
  bank: string
}

export interface NorthStarMetrics {
  currency: 'CLP'
  /** Eje temporal explícito: primer evento de acción válido en UTC. */
  monthBasis: 'first_action_at_utc'
  /** Suma total del período en CLP (deduplicada por análisis). */
  totalAmount: number
  /** Total de análisis distintos con al menos una acción válida. */
  totalAnalyses: number
  /** Serie mensual ordenada ascendente (solo meses con acción válida). */
  byMonth: NorthStarMonthBucket[]
  /** Desglose por mes y banco, ordenado por month asc y bank asc. */
  byMonthAndBank: NorthStarMonthBankBucket[]
}

const TZ_SUFFIX_RE = /(?:[zZ]|[+-]\d{2}(?::?\d{2})?)$/

function toAmount(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

function parseEventTimeMs(value: string | null | undefined): number | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  // Un timestamp sin offset de Postgres se interpreta como UTC (independiente de TZ del proceso).
  const normalized = TZ_SUFFIX_RE.test(trimmed) ? trimmed : `${trimmed}Z`
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}

function extractAnalysisId(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const raw = (metadata as Record<string, unknown>).analysis_id
  return typeof raw === 'string' && raw.length > 0 ? raw : null
}

export function computeNorthStarMetrics(
  analyses: readonly NorthStarAnalysisInput[],
  events: readonly NorthStarEventInput[],
): NorthStarMetrics {
  const eligibleStatuses = new Set<string>(NORTH_STAR_ELIGIBLE_STATUSES)
  const actionTypes = new Set<string>(NORTH_STAR_ACTION_EVENT_TYPES)

  const eligibleById = new Map<string, { userId: string | null; bank: string; amount: number }>()
  for (const a of analyses) {
    if (!a || typeof a.id !== 'string' || a.id.length === 0) continue
    if (!a.status || !eligibleStatuses.has(a.status)) continue
    const trimmedBank = typeof a.bank === 'string' ? a.bank.trim() : ''
    eligibleById.set(a.id, {
      userId: typeof a.user_id === 'string' && a.user_id.length > 0 ? a.user_id : null,
      bank: trimmedBank || UNKNOWN_BANK,
      amount: toAmount(a.recoverable_amount ?? a.amount_recoverable),
    })
  }

  // Primera acción válida (timestamp mínimo) por analysis_id.
  const firstActionByAnalysis = new Map<string, number>()
  for (const ev of events) {
    if (!ev || !actionTypes.has(ev.event_type)) continue
    const analysisId = extractAnalysisId(ev.metadata)
    if (!analysisId) continue
    const analysis = eligibleById.get(analysisId)
    if (!analysis) continue
    // Integridad cross-tenant: metadata.analysis_id lo elige el cliente al insertar
    // el evento, mientras que events.user_id lo garantiza RLS (auth.uid()). Exigir
    // igualdad evita que un usuario marque como "en acción" análisis de otro usuario.
    if (!ev.user_id || analysis.userId !== ev.user_id) continue
    const ts = parseEventTimeMs(ev.created_at)
    if (ts === null) continue
    const prev = firstActionByAnalysis.get(analysisId)
    if (prev === undefined || ts < prev) firstActionByAnalysis.set(analysisId, ts)
  }

  const monthMap = new Map<string, NorthStarMonthBucket>()
  const bankMap = new Map<string, NorthStarMonthBankBucket>()
  let totalAmount = 0
  let totalAnalyses = 0

  for (const [analysisId, ts] of firstActionByAnalysis) {
    const analysis = eligibleById.get(analysisId)!
    const month = new Date(ts).toISOString().slice(0, 7)
    totalAmount += analysis.amount
    totalAnalyses += 1

    const mBucket = monthMap.get(month) ?? { month, amount: 0, analysesCount: 0 }
    mBucket.amount += analysis.amount
    mBucket.analysesCount += 1
    monthMap.set(month, mBucket)

    const bankKey = `${month}\u0000${analysis.bank}`
    const bBucket = bankMap.get(bankKey) ?? {
      month,
      bank: analysis.bank,
      amount: 0,
      analysesCount: 0,
    }
    bBucket.amount += analysis.amount
    bBucket.analysesCount += 1
    bankMap.set(bankKey, bBucket)
  }

  // Orden por code points (no localeCompare) para ser determinista entre entornos/ICU.
  const byMonth = [...monthMap.values()].sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0))
  const byMonthAndBank = [...bankMap.values()].sort((a, b) => {
    if (a.month !== b.month) return a.month < b.month ? -1 : 1
    return a.bank < b.bank ? -1 : a.bank > b.bank ? 1 : 0
  })

  return {
    currency: 'CLP',
    monthBasis: 'first_action_at_utc',
    totalAmount,
    totalAnalyses,
    byMonth,
    byMonthAndBank,
  }
}
