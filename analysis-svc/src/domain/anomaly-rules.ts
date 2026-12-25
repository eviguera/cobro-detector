import type { DetectedAnomaly, ParsedTransaction } from './analysis-result.entity.js'

/**
 * Motor de reglas determinístico de CobroDetector.
 *
 * Objetivo: precisión antes que volumen. Cada hallazgo debe poder explicarse
 * con transacciones concretas y su monto recuperable debe ser la suma de
 * cobros que realmente sobran (nunca el total del cargo legítimo).
 */

const COMMISSION_RE =
  /(comisi[oó]n|comissao|com\.?\s*(de\s*)?(cr[eé]dito|credito|tc|avance|compra)|cargo\s+por\s+comisi[oó]n)/i

const INTEREST_RE = /(?<!sin\s)(inter[eé]s(?:es)?|int\.?\s*corriente)/i

const INSTALLMENT_RE =
  /((\d{1,2})\s*(cuotas?|c\/)\s*(sin\s*inter[eé]s|0\s*%|sin\s*interes)?|cuota\s*\d+\s*\/\s*\d+|venta\s+en\s+cuotas)/i

const GENERIC_RE =
  /^(com|com\.|cargo|cobro|serv|servicio|fee|adm|admin|administraci[oó]n|trf|transf|transacci[oó]n|operaci[oó]n)\b/i

const KNOWN_FEE_RE =
  /(mantenci[oó]n|mantencion|administraci[oó]n|administracion|seguro|anualidad|suscripci[oó]n|suscripcion|impuesto|iva|patente|comisi[oó]n\s+por\s+mantenci[oó]n)/i

/**
 * Descriptores que declaran un gasto recurrente (suscripción o servicio
 * mensual). Se evalúan sobre texto normalizado (minúsculas, sin acentos).
 */
const RECURRING_EXPENSE_RE =
  /(suscripcion|membresia|mensual|pago automatico|plan mensual|servicio mensual|servicios recurrentes)/i

/**
 * Comercios que cobran de forma recurrente por diseño. Un mismo monto repetido
 * mes a mes en estos comercios es una suscripción legítima, no un duplicado.
 */
const KNOWN_RECURRING_MERCHANT_RE =
  /(netflix|spotify|disney|hbo|\bmax\b|prime video|youtube|apple|icloud|google one|dropbox|adobe|microsoft|office 365|notion|figma|openai|chatgpt|github|duolingo|canva|audible|kindle|paramount|crunchyroll|deezer|tidal|isapre|fonasa|\bafp\b|seguro|entel|movistar|\bclaro\b|\bwom\b|vtr|directv|starlink)/

const STOP_WORDS = new Set([
  'de', 'del', 'la', 'el', 'los', 'las', 'por', 'para', 'con', 'sin', 'y', 'en',
  'comision', 'comisión', 'credito', 'crédito', 'tc', 'td', 'compra', 'venta',
  'cuota', 'cuotas', 'pago', 'cargo', 'abono', 'transaccion', 'transacción',
  'nacional', 'internacional', 'internet', 'web', 'app',
  'interes', 'intereses', 'corriente',
  // "BANCO" es un prefijo de institución, no un comercio: normalizarlo evita
  // que "BANCO SCOTIABANK" y "SCOTIABANK" (o la venta y el interés de Banco de
  // Chile) queden con merchantKey distinto.
  'banco',
])

export const SEVERITY_SCORE: Record<DetectedAnomaly['severity'], number> = {
  high: 3,
  medium: 2,
  low: 1,
}

function normalizeText(value: string): string {
  return (value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s./-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function monthOf(date: string): string {
  return (date ?? '').slice(0, 7)
}

function daysBetween(a: string, b: string): number {
  const first = new Date(`${a}T00:00:00Z`).getTime()
  const second = new Date(`${b}T00:00:00Z`).getTime()
  if (!Number.isFinite(first) || !Number.isFinite(second)) return Number.MAX_SAFE_INTEGER
  return Math.abs(first - second) / 86_400_000
}

function merchantTokens(description: string): string[] {
  return normalizeText(description)
    .replace(/\d+/g, ' ')
    .split(' ')
    .filter((token) => token.length > 2 && !STOP_WORDS.has(token))
}

export function merchantKey(description: string): string {
  // Conservamos todos los tokens significativos: truncar a 3 hacía colisionar
  // descripciones distintas (p. ej. transferencias a beneficiarios diferentes
  // que comparten el mismo prefijo bancario).
  return merchantTokens(description).join(' ')
}

/**
 * Código de operación explícito en la glosa (p. ej. "OP 1001").
 * Dos comisiones de operaciones distintas no son un cobro duplicado aunque
 * compartan comercio y monto.
 */
function operationCode(description: string): string {
  const match = description.match(/\bop(?:eraci[oó]n)?\s*[:.#-]?\s*([a-z0-9-]+)\b/i)
  return match ? match[1].toLowerCase() : ''
}

export function isCommission(description: string): boolean {
  return COMMISSION_RE.test(description)
}

export function isInterest(description: string): boolean {
  return INTEREST_RE.test(description)
}

export function isInstallmentSale(description: string): boolean {
  return INSTALLMENT_RE.test(description)
}

function isKnownFee(description: string): boolean {
  return KNOWN_FEE_RE.test(description)
}

/**
 * Claves de sistema que, aunque usan prefijos genéricos, describen una
 * operación legítima e identificable: transferencias con folio, servicios
 * básicos ("SERVICIO DE AGUA/LUZ") y cargos por emisión. No son cargos sin
 * respaldo y no deben emitirse como `unknown_charge`.
 */
function isLegitimateSystemDescriptor(normalized: string): boolean {
  if (/^(?:trf|transf(?:erencia)?)\s+(?:n[°º]?\s*)?\d+\b/.test(normalized)) return true
  if (/^servicio\s+de\s+[a-z]{3,}\b/.test(normalized)) return true
  if (/^cargo\s+por\s+emision\b/.test(normalized)) return true
  return false
}

function isGenericDescription(description: string): boolean {
  const normalized = normalizeText(description)
  if (normalized.length === 0) return true
  if (isLegitimateSystemDescriptor(normalized)) return false

  // Un comercio corto ("UBER", "SHELL") NO es un cargo genérico. Solo lo son
  // descripciones con prefijo de sistema (COM, CARGO, SERV…) o códigos sin
  // ningún token alfabético identificable.
  if (GENERIC_RE.test(normalized)) {
    // "PAGO TARJETA" es una operación normal, no un cargo sin respaldo.
    if (/^pago\b/.test(normalized)) return false
    const tokens = normalized.split(' ').filter(Boolean)
    return tokens.length <= 3
  }

  const alphaTokens = normalized
    .split(' ')
    .filter((token) => /^[a-z]{4,}$/.test(token))
  return alphaTokens.length === 0
}

function amountsClose(a: number, b: number): boolean {
  const diff = Math.abs(Math.abs(a) - Math.abs(b))
  return diff <= Math.max(1, Math.abs(a) * 0.01)
}

/* -------------------------------------------------------------------------- */
/* Recurrencia legítima (suscripciones y servicios mensuales)                  */
/* -------------------------------------------------------------------------- */

export function isRecurringExpense(description: string): boolean {
  const normalized = normalizeText(description)
  return RECURRING_EXPENSE_RE.test(normalized) || KNOWN_RECURRING_MERCHANT_RE.test(normalized)
}

/**
 * Cadencia de cobro recurrente: ~1 mes (25–35 días) o un múltiplo de mes
 * calendario. La tolerancia crece con el número de meses para absorber meses
 * de 28/31 días y feriados, pero nunca lo suficiente como para confundir dos
 * cobros del mismo día o de la misma semana con una suscripción.
 */
export function isRecurringCadence(firstDate: string, secondDate: string): boolean {
  const gap = daysBetween(firstDate, secondDate)

  // Un ciclo mensual acepta entre 25 y 35 días.
  if (gap >= 25 && gap <= 35) return true

  // Múltiplos (bimestral, trimestral, semestral, anual…).
  const months = Math.round(gap / 30.44)
  if (months < 2) return false

  const expected = months * 30.44
  const tolerance = Math.max(5, months * 4)
  return Math.abs(gap - expected) <= tolerance
}

/**
 * IDs de transacciones que forman parte de una serie recurrente legítima.
 *
 * Condiciones acumulativas: mismo comercio normalizado, monto igual o similar,
 * al menos dos ocurrencias con cadencia mensual (o múltiplo) y un descriptor
 * que declare recurrencia (suscripción/servicio/mensual o comercio conocido).
 */
function recurringTransactionIds(transactions: ParsedTransaction[]): Set<string> {
  const recurring = new Set<string>()
  const groups = new Map<string, ParsedTransaction[]>()

  for (const tx of transactions) {
    if (tx.amount >= 0) continue
    if (!isRecurringExpense(tx.description)) continue
    const key = merchantKey(tx.description)
    if (key === '') continue
    const group = groups.get(key) ?? []
    group.push(tx)
    groups.set(key, group)
  }

  for (const group of groups.values()) {
    if (group.length < 2) continue
    const sorted = group.toSorted((a, b) => a.date.localeCompare(b.date))

    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        if (!amountsClose(sorted[i].amount, sorted[j].amount)) continue
        if (!isRecurringCadence(sorted[i].date, sorted[j].date)) continue
        recurring.add(sorted[i].id)
        recurring.add(sorted[j].id)
      }
    }
  }

  return recurring
}

/**
 * ¿La transacción tiene un gemelo dentro de la ventana corta de duplicados?
 * Los duplicados reales ocurren el mismo día o a pocos días; ese patrón manda
 * sobre cualquier apariencia de recurrencia.
 */
function hasShortWindowTwin(tx: ParsedTransaction, pool: ParsedTransaction[]): boolean {
  const key = merchantKey(tx.description)
  return pool.some(
    (other) =>
      other.id !== tx.id &&
      merchantKey(other.description) === key &&
      amountsClose(other.amount, tx.amount) &&
      daysBetween(other.date, tx.date) <= 10
  )
}

function roundMoney(value: number): number {
  return Math.round(Math.abs(value))
}

function clampConfidence(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)))
}

function buildEvidence(
  transactions: ParsedTransaction[],
  merchant?: string
): DetectedAnomaly['evidence'] {
  const dates = [...new Set(transactions.map((tx) => tx.date))].sort()
  return {
    period: monthOf(dates[0] ?? ''),
    merchant: merchant || undefined,
    count: transactions.length,
    dates,
    amounts: transactions.map((tx) => roundMoney(tx.amount)),
  }
}

function recommendationFor(type: string): string {
  switch (type) {
    case 'duplicate_commission':
    case 'duplicate_charge':
      return 'Presenta la carta en el banco y solicita el reverso de las comisiones repetidas. Cita la fecha y el monto de cada una; el banco tiene 10 días hábiles para responder.'
    case 'installment_error':
      return 'Solicita el recálculo de las cuotas. Adjunta el comprobante de la venta en cuotas sin interés y las cuotas cobradas de más.'
    case 'unknown_charge':
      return 'Pide por escrito el detalle del cargo. Si no pueden justificarlo, exige el reverso inmediato. Si no responden en 10 días, escala a la CMF.'
    case 'incorrect_charge':
      return 'Compara el cargo con tus registros. Si no corresponde, presenta la carta solicitando el reverso del monto.'
    default:
      return 'Presenta la carta en el banco para solicitar el reverso del cargo detectado.'
  }
}

/* -------------------------------------------------------------------------- */
/* Regla 1: comisión de crédito repetida                                      */
/* -------------------------------------------------------------------------- */

function detectDuplicateCommissions(transactions: ParsedTransaction[]): DetectedAnomaly[] {
  const anomalies: DetectedAnomaly[] = []
  const commissions = transactions.filter(
    (tx) => tx.amount < 0 && isCommission(tx.description) && !isKnownFee(tx.description)
  )

  const groups = new Map<string, ParsedTransaction[]>()
  for (const tx of commissions) {
    // Agrupamos por monto exacto (no por bucket de $100 con tolerancia 1%) y
    // por código de operación: dos comisiones legítimas de operaciones o
    // montos distintos no son un duplicado.
    const key = `${monthOf(tx.date)}|${merchantKey(tx.description)}|${roundMoney(tx.amount)}|${operationCode(tx.description)}`
    const group = groups.get(key) ?? []
    group.push(tx)
    groups.set(key, group)
  }

  for (const group of groups.values()) {
    if (group.length < 2) continue
    const baseAmount = roundMoney(group[0].amount)
    if (!group.every((tx) => Math.abs(roundMoney(tx.amount) - baseAmount) <= 1)) continue

    const sorted = group.toSorted((a, b) => a.date.localeCompare(b.date))
    const extras = sorted.slice(1)
    const recoverableAmount = extras.reduce((sum, tx) => sum + roundMoney(tx.amount), 0)
    if (recoverableAmount <= 0) continue

    const merchant = merchantKey(sorted[0].description)
    const hasInstallmentContext = transactions.some(
      (tx) =>
        monthOf(tx.date) === monthOf(sorted[0].date) &&
        isInstallmentSale(tx.description) &&
        (merchant === '' || merchantKey(tx.description) === merchant)
    )

    const confidence = clampConfidence(hasInstallmentContext ? 92 : 68)
    const severity = hasInstallmentContext ? 'high' : 'medium'

    anomalies.push({
      type: 'duplicate_commission',
      severity,
      title: `Comisión de crédito cobrada ${group.length} veces`,
      description: `La comisión de crédito debe cobrarse una sola vez por operación. Detectamos ${group.length} cobros${merchant ? ` asociados a "${merchant}"` : ''} en ${monthOf(sorted[0].date)}.`,
      detail: `Período: ${monthOf(sorted[0].date)} · Monto unitario: $${roundMoney(sorted[0].amount).toLocaleString('es-CL')} · Cobros: ${group.length}`,
      recoverableAmount,
      transactionRefs: extras.map((tx) => tx.id),
      confidence,
      evidence: buildEvidence(sorted, merchant),
      recommendedAction: recommendationFor('duplicate_commission'),
    })
  }

  return anomalies
}

/* -------------------------------------------------------------------------- */
/* Regla 2: cobro duplicado (mismo monto, mismo comercio, ventana corta)       */
/* -------------------------------------------------------------------------- */

function detectDuplicateCharges(transactions: ParsedTransaction[]): DetectedAnomaly[] {
  const anomalies: DetectedAnomaly[] = []
  const pool = transactions.filter(
    (tx) =>
      tx.amount < 0 &&
      !isCommission(tx.description) &&
      !isInterest(tx.description) &&
      merchantKey(tx.description) !== ''
  )

  // Una suscripción legítima repite el mismo monto mes a mes. Se excluye del
  // clustering de duplicados SOLO si no tiene un vecino dentro de la ventana
  // corta: si lo tiene, el cobro repetido es real y debe detectarse igual.
  const recurring = recurringTransactionIds(transactions)
  const charges = pool.filter(
    (tx) => !recurring.has(tx.id) || hasShortWindowTwin(tx, pool)
  )

  const groups = new Map<string, ParsedTransaction[]>()
  for (const tx of charges) {
    const key = `${merchantKey(tx.description)}|${roundMoney(tx.amount)}`
    const group = groups.get(key) ?? []
    group.push(tx)
    groups.set(key, group)
  }

  for (const group of groups.values()) {
    if (group.length < 2) continue
    const sorted = group.toSorted((a, b) => a.date.localeCompare(b.date))

    // Solo confirmamos duplicados en una misma fecha: dos compras repetidas
    // del mismo monto en días distintos son un patrón de consumo legítimo
    // (café, transporte), no un doble cobro. Exigir el mismo día evita esos
    // falsos positivos sin perder los duplicados reales.
    let cluster: ParsedTransaction[] = [sorted[0]]
    const flush = () => {
      if (cluster.length < 2) return
      const extras = cluster.slice(1)
      const recoverableAmount = extras.reduce((sum, tx) => sum + roundMoney(tx.amount), 0)
      if (recoverableAmount <= 0) return

      const sameDay = new Set(cluster.map((tx) => tx.date)).size === 1
      const confidence = clampConfidence(sameDay ? 80 : 62)
      const merchant = merchantKey(cluster[0].description)

      anomalies.push({
        type: 'duplicate_charge',
        severity: sameDay ? 'high' : 'medium',
        title: `Cobro duplicado: ${merchant || cluster[0].description.slice(0, 32)}`,
        description: `Se detectó el mismo cargo de $${roundMoney(cluster[0].amount).toLocaleString('es-CL')} ${cluster.length} veces en ${sameDay ? 'la misma fecha' : 'menos de 10 días'}.`,
        detail: `Fechas: ${cluster.map((tx) => tx.date).join(', ')} · Monto unitario: $${roundMoney(cluster[0].amount).toLocaleString('es-CL')}`,
        recoverableAmount,
        transactionRefs: extras.map((tx) => tx.id),
        confidence,
        evidence: buildEvidence(cluster, merchant),
        recommendedAction: recommendationFor('duplicate_charge'),
      })
    }

    for (const tx of sorted.slice(1)) {
      const previous = cluster[cluster.length - 1]
      if (previous.date === tx.date && amountsClose(previous.amount, tx.amount)) {
        cluster.push(tx)
      } else {
        flush()
        cluster = [tx]
      }
    }
    flush()
  }

  return anomalies
}

/* -------------------------------------------------------------------------- */
/* Regla 3: intereses cobrados en ventas "sin interés"                        */
/* -------------------------------------------------------------------------- */

function detectInstallmentErrors(transactions: ParsedTransaction[]): DetectedAnomaly[] {
  const anomalies: DetectedAnomaly[] = []
  const sales = transactions.filter((tx) => tx.amount < 0 && isInstallmentSale(tx.description))
  const interests = transactions.filter((tx) => tx.amount < 0 && isInterest(tx.description))

  const usedInterestIds = new Set<string>()

  for (const sale of sales) {
    const merchant = merchantKey(sale.description)
    // Una venta sin comercio identificable no puede ser comodín para emparejar
    // cualquier interés del mismo mes: sin contexto de comercio/operación no
    // hay evidencia de que el interés pertenezca a esa venta en cuotas.
    if (merchant === '') continue
    const sameMonth = interests.filter(
      (tx) =>
        !usedInterestIds.has(tx.id) &&
        monthOf(tx.date) === monthOf(sale.date) &&
        merchantKey(tx.description) === merchant
    )
    if (sameMonth.length === 0) continue

    const recoverableAmount = sameMonth.reduce((sum, tx) => sum + roundMoney(tx.amount), 0)
    if (recoverableAmount <= 0) continue

    sameMonth.forEach((tx) => usedInterestIds.add(tx.id))

    anomalies.push({
      type: 'installment_error',
      severity: 'high',
      title: `Intereses en venta sin interés${merchant ? `: ${merchant}` : ''}`,
      description: `${sale.description} se pactó en cuotas sin interés, pero se cobraron intereses en el mismo período.`,
      detail: `Venta: ${sale.date} · Intereses: ${sameMonth.map((tx) => tx.date).join(', ')} · Monto: $${recoverableAmount.toLocaleString('es-CL')}`,
      recoverableAmount,
      transactionRefs: sameMonth.map((tx) => tx.id),
      confidence: clampConfidence(merchant ? 78 : 62),
      evidence: buildEvidence(sameMonth, merchant),
      recommendedAction: recommendationFor('installment_error'),
    })
  }

  return anomalies
}

/* -------------------------------------------------------------------------- */
/* Regla 4: cargos genéricos sin descripción verificable                      */
/* -------------------------------------------------------------------------- */

function detectGenericCharges(transactions: ParsedTransaction[]): DetectedAnomaly[] {
  const anomalies: DetectedAnomaly[] = []

  const candidates = transactions.filter(
    (tx) =>
      tx.amount < 0 &&
      roundMoney(tx.amount) >= 1_000 &&
      !isCommission(tx.description) &&
      !isInterest(tx.description) &&
      !isInstallmentSale(tx.description) &&
      !isKnownFee(tx.description) &&
      // Un descriptor de servicio recurrente ("SERVICIO MENSUAL", "PLAN
      // MENSUAL", "SUSCRIPCION…") explica el cargo. Marcarlo como "sin
      // descripción clara" era el principal falso positivo del motor.
      !isRecurringExpense(tx.description) &&
      isGenericDescription(tx.description)
  )

  for (const tx of candidates) {
    anomalies.push({
      type: 'unknown_charge',
      severity: 'low',
      title: `Cargo sin descripción clara: "${tx.description.slice(0, 40)}"`,
      description:
        'El cargo tiene una descripción genérica o un código que no permite asociarlo a una operación real. Pide el detalle antes de reclamarlo como definitivo.',
      detail: `Fecha: ${tx.date} · Monto: $${roundMoney(tx.amount).toLocaleString('es-CL')} · Descripción original: ${tx.description}`,
      recoverableAmount: roundMoney(tx.amount),
      transactionRefs: [tx.id],
      confidence: 42,
      evidence: buildEvidence([tx]),
      recommendedAction: recommendationFor('unknown_charge'),
    })
  }

  return anomalies
}

/* -------------------------------------------------------------------------- */
/* Regla 5: anomalías etiquetadas en el propio CSV                            */
/* -------------------------------------------------------------------------- */

const LABELED_TYPES: Record<string, { type: string; severity: DetectedAnomaly['severity'] }> = {
  COBRO_DOBLE: { type: 'duplicate_commission', severity: 'high' },
  COBRO_ALTO_DUPLICADO: { type: 'duplicate_commission', severity: 'high' },
  COBRO_INCORRECTO: { type: 'incorrect_charge', severity: 'medium' },
}

function detectLabeledAnomalies(transactions: ParsedTransaction[]): DetectedAnomaly[] {
  const anomalies: DetectedAnomaly[] = []
  const processed = new Set<string>()
  const byId = new Map(transactions.map((tx) => [tx.id, tx]))

  for (const tx of transactions) {
    const rawLabel = (tx.tipoAnomalia ?? '').toUpperCase()
    const mapping = LABELED_TYPES[rawLabel]
    if (!mapping || processed.has(tx.id)) continue

    processed.add(tx.id)
    const group: ParsedTransaction[] = [tx]

    if (tx.idTransaccionReferencia) {
      const partner = byId.get(tx.idTransaccionReferencia)
      if (partner && !processed.has(partner.id)) {
        group.push(partner)
        processed.add(partner.id)
      }
    }

    group.sort((a, b) => a.date.localeCompare(b.date))
    const extras = group.length > 1 ? group.slice(1) : group
    const recoverableAmount = extras.reduce((sum, item) => sum + roundMoney(item.amount), 0)
    if (recoverableAmount <= 0) continue

    const reason = tx.motivoReclamo?.trim()
    const merchant = merchantKey(tx.description)

    anomalies.push({
      type: mapping.type,
      severity: mapping.severity,
      title:
        mapping.type === 'incorrect_charge'
          ? reason || `Cobro incorrecto: ${tx.description.slice(0, 48)}`
          : `Cobro duplicado: ${merchant || tx.description.slice(0, 48)}`,
      description:
        reason ||
        `El propio estado de cuenta marca este cargo como ${rawLabel.replaceAll('_', ' ').toLowerCase()}.`,
      detail: `Origen: etiqueta del archivo · Fechas: ${group.map((item) => item.date).join(', ')} · Monto: $${recoverableAmount.toLocaleString('es-CL')}`,
      recoverableAmount,
      transactionRefs: extras.map((item) => item.id),
      confidence: 98,
      evidence: buildEvidence(group, merchant),
      recommendedAction: recommendationFor(mapping.type),
    })
  }

  return anomalies
}

export function detectRuleAnomalies(transactions: ParsedTransaction[]): DetectedAnomaly[] {
  const labeled = detectLabeledAnomalies(transactions)

  // Las filas ya etiquetadas por el CSV (o referenciadas por una etiqueta) no
  // deben volver a detectarse con otra regla: duplicaría el hallazgo y el monto.
  const claimedByLabel = new Set(labeled.flatMap((anomaly) => anomaly.transactionRefs))
  const remaining = transactions.filter(
    (tx) => !claimedByLabel.has(tx.id) && !(tx.tipoAnomalia ?? '').trim()
  )

  return [
    ...labeled,
    ...detectDuplicateCommissions(remaining),
    ...detectInstallmentErrors(remaining),
    ...detectDuplicateCharges(remaining),
    ...detectGenericCharges(remaining),
  ]
}

/* -------------------------------------------------------------------------- */
/* Normalización de anomalías de IA                                           */
/* -------------------------------------------------------------------------- */

export function normalizeAiAnomalies(
  raw: Array<Record<string, unknown>>,
  transactions: ParsedTransaction[]
): DetectedAnomaly[] {
  const byId = new Map(transactions.map((tx) => [tx.id, tx]))
  const anomalies: DetectedAnomaly[] = []

  for (const item of raw) {
    const type = typeof item.type === 'string' ? item.type : ''
    const title = typeof item.title === 'string' ? item.title.trim() : ''
    const rawRefs = Array.isArray(item.transactionRefs)
      ? item.transactionRefs.filter((ref): ref is string => typeof ref === 'string')
      : []
    // La IA puede describir patrones, pero no puede inventar cobros. Si
    // referencia una transacción que no existe, se descarta el hallazgo
    // completo: una referencia válida mezclada con inventadas indica que el
    // modelo está alucinando y no es evidencia confiable.
    const hasUnknownRef = rawRefs.some((ref) => !byId.has(ref))
    const refs = rawRefs.filter((ref) => byId.has(ref))
    if (!type || !title || refs.length === 0 || hasUnknownRef) continue

    const referenced = refs.map((ref) => byId.get(ref)!).filter(Boolean)
    const maxRecoverable = referenced.reduce((sum, tx) => sum + roundMoney(tx.amount), 0)
    const declared = Number(item.recoverableAmount)
    if (!Number.isFinite(declared) || declared <= 0) continue

    anomalies.push({
      type,
      severity: item.severity === 'high' || item.severity === 'medium' ? item.severity : 'low',
      title,
      description:
        typeof item.description === 'string' && item.description.trim()
          ? item.description.trim().slice(0, 500)
          : 'Hallazgo detectado por el modelo de lenguaje.',
      detail: typeof item.detail === 'string' ? item.detail.slice(0, 500) : undefined,
      recoverableAmount: Math.min(roundMoney(declared), maxRecoverable),
      transactionRefs: refs,
      confidence: 58,
      evidence: buildEvidence(referenced, merchantKey(referenced[0]?.description ?? '')),
      recommendedAction: recommendationFor(type),
    })
  }

  return anomalies
}

/* -------------------------------------------------------------------------- */
/* Merge y anti doble conteo                                                  */
/* -------------------------------------------------------------------------- */

export function mergeAnomalies(
  ruleAnomalies: DetectedAnomaly[],
  aiAnomalies: DetectedAnomaly[]
): DetectedAnomaly[] {
  // Confianza máxima que el motor determinístico respalda por transacción.
  const ruleConfidenceByRef = new Map<string, number>()
  for (const anomaly of ruleAnomalies) {
    for (const ref of anomaly.transactionRefs) {
      ruleConfidenceByRef.set(
        ref,
        Math.max(ruleConfidenceByRef.get(ref) ?? 0, anomaly.confidence ?? 0)
      )
    }
  }

  // La segunda opinión de IA nunca puede superar la confianza de la regla
  // determinística que cubre las mismas transacciones: la regla es
  // reproducible y auditable, la IA no.
  const cappedAi = aiAnomalies.map((anomaly) => {
    const refs = [...new Set(anomaly.transactionRefs)]
    const ruleConfidence = refs.reduce(
      (best, ref) => Math.max(best, ruleConfidenceByRef.get(ref) ?? 0),
      0
    )
    return {
      ...anomaly,
      transactionRefs: refs,
      confidence:
        ruleConfidence > 0
          ? Math.min(anomaly.confidence ?? 0, ruleConfidence)
          : anomaly.confidence ?? 0,
    }
  })

  const merged: DetectedAnomaly[] = []

  // Las reglas se procesan primero: en un empate de confianza, la
  // representación determinística es la que sobrevive.
  for (const anomaly of [...ruleAnomalies, ...cappedAi]) {
    const refs = [...new Set(anomaly.transactionRefs)]
    if (refs.length === 0) continue

    // Dedupe por transacciones compartidas SIN importar el `type`: si dos
    // hallazgos hablan de los mismos cobros, son el mismo hallazgo aunque la
    // IA lo etiquete distinto.
    const existing = merged.find((candidate) =>
      candidate.transactionRefs.some((ref) => refs.includes(ref))
    )

    if (!existing) {
      merged.push({ ...anomaly, transactionRefs: refs })
      continue
    }

    // Conservamos la representación de mayor confianza (empate → la que ya
    // estaba, es decir, la determinística) y unimos la evidencia.
    const incomingWins = (anomaly.confidence ?? 0) > (existing.confidence ?? 0)
    const representation = incomingWins ? anomaly : existing

    existing.type = representation.type
    existing.title = representation.title
    existing.description = representation.description
    existing.detail = representation.detail
    existing.recommendedAction = representation.recommendedAction
    existing.evidence = representation.evidence
    existing.transactionRefs = [...new Set([...existing.transactionRefs, ...refs])]
    existing.confidence = Math.max(existing.confidence ?? 0, anomaly.confidence ?? 0)
    existing.severity =
      SEVERITY_SCORE[anomaly.severity] > SEVERITY_SCORE[existing.severity]
        ? anomaly.severity
        : existing.severity
    existing.recoverableAmount = Math.max(existing.recoverableAmount, anomaly.recoverableAmount)
  }

  // Cada transacción recuperable se reclama una sola vez. Tras el dedupe por
  // refs los hallazgos son disjuntos, así que este paso solo actúa como red de
  // seguridad contra solapamientos residuales.
  const claimed = new Set<string>()
  const unique: DetectedAnomaly[] = []

  for (const anomaly of merged.sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))) {
    const refs = [...new Set(anomaly.transactionRefs)]
    const unclaimed = refs.filter((ref) => !claimed.has(ref))

    if (refs.length > 0 && unclaimed.length === 0) continue

    const amount = Math.max(0, Math.round(anomaly.recoverableAmount))
    if (amount === 0) continue

    unclaimed.forEach((ref) => claimed.add(ref))
    unique.push({
      ...anomaly,
      transactionRefs: unclaimed.length > 0 ? unclaimed : refs,
      recoverableAmount: amount,
    })
  }

  return unique.sort(
    (a, b) =>
      SEVERITY_SCORE[b.severity] - SEVERITY_SCORE[a.severity] ||
      b.recoverableAmount - a.recoverableAmount
  )
}

/* -------------------------------------------------------------------------- */
/* Resumen determinístico (fallback si la IA no responde)                     */
/* -------------------------------------------------------------------------- */

export function buildDeterministicSummary(
  anomalies: DetectedAnomaly[],
  totalTransactions: number,
  bank?: string
): string {
  const bankLabel = bank ? ` de ${bank}` : ''

  if (anomalies.length === 0) {
    return `Revisamos ${totalTransactions} movimientos${bankLabel} y no encontramos comisiones duplicadas, intereses en cuotas sin interés ni cargos sin respaldo.`
  }

  const total = anomalies.reduce((sum, anomaly) => sum + anomaly.recoverableAmount, 0)
  const largest = anomalies.reduce((best, anomaly) =>
    anomaly.recoverableAmount > best.recoverableAmount ? anomaly : best
  )
  const high = anomalies.filter((anomaly) => anomaly.severity === 'high').length

  return [
    `Revisamos ${totalTransactions} movimientos${bankLabel} y detectamos ${anomalies.length} hallazgo${anomalies.length === 1 ? '' : 's'} por un total de $${total.toLocaleString('es-CL')}.`,
    high > 0 ? `${high} son de prioridad alta.` : '',
    `El más relevante: ${largest.title} ($${largest.recoverableAmount.toLocaleString('es-CL')}).`,
    'Revisa la evidencia de cada hallazgo y presenta la carta en el banco.',
  ]
    .filter(Boolean)
    .join(' ')
}
