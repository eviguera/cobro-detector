import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DetectedAnomaly } from '../domain/analysis-result.entity.js'
import type { AiProvider } from '../domain/ports/ai-provider.port.js'
import type { PipelineService, PipelineOptions } from '../domain/pipeline.service.js'
import { BANKS } from '../infrastructure/adapters/parser-constants.js'

/**
 * Línea base etiquetada del motor determinístico de analysis-svc.
 *
 * Este módulo concentra la lógica pura (validación del manifiesto, matching
 * predicho↔ground truth, métricas, clasificación de causas de FP y render de
 * reportes) y el orquestador que ejecuta el pipeline real (`PipelineService`
 * con los parsers reales) sobre los fixtures de `benchmarks/labeled/`.
 *
 * No llama a ninguna API externa: el CLI inyecta un `AiProvider` que devuelve
 * exactamente el mismo resultado que `GroqAiAdapter.analyze` cuando
 * `GROQ_API_KEY` no está definida ({ anomalies: [], summary: '', degraded: true }),
 * de modo que solo corre el motor determinístico de reglas.
 */

export const ANOMALY_TYPES = [
  'duplicate_commission',
  'installment_error',
  'duplicate_charge',
  'unknown_charge',
  'incorrect_charge',
] as const

export type KnownAnomalyType = (typeof ANOMALY_TYPES)[number]

export const SUPPORTED_FORMATS = ['csv', 'xlsx', 'pdf'] as const
export type LabeledFormat = (typeof SUPPORTED_FORMATS)[number]

/**
 * Provider sin IA para el benchmark: devuelve el mismo resultado observable que
 * `GroqAiAdapter` cuando Groq no está configurado (0 anomalías de IA y resumen
 * vacío, del que PipelineService arma `buildDeterministicSummary`). Garantiza
 * que la corrida nunca toque la red aunque GROQ_API_KEY esté presente en el env.
 */
export const deterministicAiProvider: AiProvider = {
  async analyze() {
    return { anomalies: [], summary: '', degraded: true }
  },
}

/** Nombres canónicos de banco que expone `detectBank` (parser-constants.BANKS). */
export const KNOWN_BANKS = [...new Set(Object.values(BANKS))]

export interface ExpectedFinding {
  type: string
  amount: number
  note?: string
}

export interface ManifestRow {
  id: string
  date: string
  description: string
  amount: number
  tipo_anomalia?: string
  id_transaccion_referencia?: string
  motivo_reclamo?: string
}

export interface LabeledCase {
  id: string
  name: string
  bank: string
  format: LabeledFormat
  file: string
  summary?: string
  rows: ManifestRow[]
  expected: ExpectedFinding[]
}

export interface LabeledManifest {
  name: string
  version: number
  synthetic: boolean
  piiDisclaimer?: string
  cases: LabeledCase[]
}

export interface PredictedFinding {
  type: string
  amount: number
  title: string
  severity: string
  confidence?: number
  merchant?: string
  dates?: string[]
  evidenceAmounts?: number[]
}

export interface MatchResult {
  tpPairs: Array<{ expected: ExpectedFinding; predicted: PredictedFinding }>
  fp: PredictedFinding[]
  fn: ExpectedFinding[]
}

export interface Metrics {
  tp: number
  fp: number
  fn: number
  precision: number
  recall: number
  f1: number
  fpRate: number
}

export interface CaseResult {
  id: string
  name: string
  bank: string
  format: LabeledFormat
  file: string
  detectedBank: string
  detectedBankMatches: boolean
  expectedCount: number
  predictedCount: number
  tp: number
  fp: number
  fn: number
  failed: boolean
  error?: string
  falsePositives: PredictedFinding[]
  unmatchedExpected: ExpectedFinding[]
  predicted: PredictedFinding[]
}

export interface BankMetrics extends Metrics {
  bank: string
  cases: number
  expected: number
  predicted: number
}

export interface TypeMetrics extends Metrics {
  type: string
  expected: number
  predicted: number
}

export interface FormatMetrics extends Metrics {
  format: LabeledFormat
  cases: number
  expected: number
  predicted: number
}

export interface FpCauseExample {
  caseId: string
  caseName: string
  bank: string
  type: string
  amount: number
  title: string
  merchant?: string
  dates?: string[]
}

export interface FpCauseSummary {
  cause: string
  count: number
  explanation: string
  examples: FpCauseExample[]
}

export interface BaselineReport {
  schemaVersion: 1
  dataset: {
    name: string
    cases: number
    expectedFindings: number
    banks: string[]
    formats: Record<LabeledFormat, number>
  }
  methodology: {
    matchingKey: string
    amountToleranceClp: number
    dateToleranceDays: number
    matching: string
    precision: string
    recall: string
    f1: string
    fpRate: string
    aiPath: string
  }
  totals: Metrics & {
    cases: number
    failedCases: number
    expected: number
    predicted: number
    detectedBankMismatches: number
  }
  byBank: BankMetrics[]
  byType: TypeMetrics[]
  byFormat: FormatMetrics[]
  fpCauses: FpCauseSummary[]
  top5FpCauses: FpCauseSummary[]
  cases: CaseResult[]
}

export interface RunLabeledBenchmarkOptions {
  manifest: LabeledManifest
  fixturesDir: string
  pipeline: Pick<PipelineService, 'run'>
  /** Opcional: inyectable para tests; por defecto lee `fixturesDir/<file>`. */
  readFixture?: (testCase: LabeledCase) => Buffer
}

const DATE_RE = /^\d{2}\/\d{2}\/\d{4}$/
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * Valida integridad estructural del manifiesto. Devuelve la lista de errores
 * (vacía si es válido).
 */
export function validateManifest(manifest: unknown): string[] {
  const errors: string[] = []
  if (!manifest || typeof manifest !== 'object') {
    return ['El manifiesto debe ser un objeto JSON.']
  }
  const candidate = manifest as Partial<LabeledManifest>
  if (typeof candidate.name !== 'string' || candidate.name.trim() === '') {
    errors.push('Falta `name` en el manifiesto.')
  }
  if (!Array.isArray(candidate.cases) || candidate.cases.length === 0) {
    errors.push('El manifiesto debe tener un arreglo `cases` no vacío.')
    return errors
  }

  const seenIds = new Set<string>()
  const seenFiles = new Set<string>()
  const bankSet = new Set(KNOWN_BANKS)
  const typeSet = new Set<string>(ANOMALY_TYPES)

  candidate.cases.forEach((testCase, index) => {
    const label = `cases[${index}]${testCase?.id ? ` (${testCase.id})` : ''}`

    if (!testCase || typeof testCase !== 'object') {
      errors.push(`${label}: caso inválido.`)
      return
    }
    if (typeof testCase.id !== 'string' || !ID_RE.test(testCase.id)) {
      errors.push(`${label}: \`id\` inválido (se espera kebab-case en minúsculas).`)
    } else if (seenIds.has(testCase.id)) {
      errors.push(`${label}: \`id\` duplicado.`)
    } else {
      seenIds.add(testCase.id)
    }

    if (typeof testCase.bank !== 'string' || !bankSet.has(testCase.bank)) {
      errors.push(
        `${label}: banco desconocido "${String(testCase.bank)}"; válidos: ${[...bankSet].join(', ')}.`,
      )
    }

    if (!SUPPORTED_FORMATS.includes(testCase.format)) {
      errors.push(
        `${label}: formato inválido "${String(testCase.format)}"; válidos: ${SUPPORTED_FORMATS.join(', ')}.`,
      )
    }

    if (typeof testCase.file !== 'string' || testCase.file.trim() === '') {
      errors.push(`${label}: falta \`file\`.`)
    } else {
      if (testCase.file.includes('/') || testCase.file.includes('\\') || testCase.file.includes('..')) {
        errors.push(`${label}: \`file\` no debe contener rutas.`)
      }
      if (testCase.id && testCase.file !== `${testCase.id}.${testCase.format}`) {
        errors.push(
          `${label}: \`file\` debe ser "${testCase.id}.${testCase.format}" (recibido "${testCase.file}").`,
        )
      }
      if (seenFiles.has(testCase.file)) {
        errors.push(`${label}: \`file\` duplicado "${testCase.file}".`)
      }
      seenFiles.add(testCase.file)
    }

    if (!Array.isArray(testCase.rows) || testCase.rows.length === 0) {
      errors.push(`${label}: debe tener al menos una fila en \`rows\`.`)
    } else {
      testCase.rows.forEach((row, rowIndex) => {
        const rowLabel = `${label}.rows[${rowIndex}]`
        if (!row || typeof row !== 'object') {
          errors.push(`${rowLabel}: fila inválida.`)
          return
        }
        if (typeof row.date !== 'string' || !DATE_RE.test(row.date)) {
          errors.push(`${rowLabel}: fecha inválida "${String(row.date)}" (se espera DD/MM/YYYY).`)
        }
        if (typeof row.description !== 'string' || row.description.trim() === '') {
          errors.push(`${rowLabel}: descripción vacía.`)
        }
        if (typeof row.amount !== 'number' || !Number.isFinite(row.amount) || row.amount === 0) {
          errors.push(`${rowLabel}: monto inválido (${String(row.amount)}).`)
        }
      })
    }

    if (!Array.isArray(testCase.expected)) {
      errors.push(`${label}: falta el arreglo \`expected\`.`)
    } else {
      testCase.expected.forEach((finding, findingIndex) => {
        const findingLabel = `${label}.expected[${findingIndex}]`
        if (!finding || typeof finding !== 'object') {
          errors.push(`${findingLabel}: hallazgo inválido.`)
          return
        }
        if (typeof finding.type !== 'string' || !typeSet.has(finding.type)) {
          errors.push(
            `${findingLabel}: tipo inválido "${String(finding.type)}"; válidos: ${[...typeSet].join(', ')}.`,
          )
        }
        if (
          typeof finding.amount !== 'number' ||
          !Number.isFinite(finding.amount) ||
          finding.amount <= 0 ||
          !Number.isInteger(finding.amount)
        ) {
          errors.push(
            `${findingLabel}: monto inválido (${String(finding.amount)}); se espera entero CLP > 0.`,
          )
        }
      })
    }
  })

  return errors
}

/** Carga el manifiesto desde disco y lanza si no es válido. */
export function loadManifest(root: string): LabeledManifest {
  const manifestPath = join(root, 'benchmarks', 'labeled', 'manifest.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as LabeledManifest
  const errors = validateManifest(manifest)
  if (errors.length > 0) {
    throw new Error(`Manifiesto inválido:\n- ${errors.join('\n- ')}`)
  }
  return manifest
}

/** Clave de emparejamiento: tipo + monto absoluto redondeado a CLP entero. */
export function findingKey(finding: { type: string; amount: number }): string {
  return `${finding.type}|${Math.round(Math.abs(finding.amount))}`
}

/**
 * Emparejamiento greedy uno-a-uno:
 * - clave: `${type}|${Math.round(Math.abs(amount))}`
 * - tolerancia de monto: 0 CLP (el monto recuperable ya es entero)
 * - tolerancia de fecha: no aplica (un hallazgo puede agregar varias fechas y
 *   los IDs de transacción generados por el parser no son estables)
 * - cada hallazgo esperado consume a lo sumo un hallazgo predicho; el orden de
 *   `expected` decide los empates cuando hay claves repetidas.
 */
export function matchFindings(
  expected: ExpectedFinding[],
  predicted: PredictedFinding[],
): MatchResult {
  const available = new Map<string, number[]>()
  predicted.forEach((item, index) => {
    const key = findingKey(item)
    const indexes = available.get(key) ?? []
    indexes.push(index)
    available.set(key, indexes)
  })

  const tpPairs: MatchResult['tpPairs'] = []
  const fn: ExpectedFinding[] = []
  const matchedPredicted = new Set<number>()

  for (const item of expected) {
    const indexes = available.get(findingKey(item)) ?? []
    if (indexes.length > 0) {
      const index = indexes.shift()!
      matchedPredicted.add(index)
      tpPairs.push({ expected: item, predicted: predicted[index] })
    } else {
      fn.push(item)
    }
  }

  const fp = predicted.filter((_, index) => !matchedPredicted.has(index))
  return { tpPairs, fp, fn }
}

/**
 * Fórmulas explícitas:
 * - precision = TP / (TP + FP)  (1 si no hubo predicciones)
 * - recall    = TP / (TP + FN)  (1 si no hubo hallazgos esperados)
 * - F1        = 2·precision·recall / (precision + recall)  (0 si ambas son 0)
 * - fpRate    = FP / (TP + FP)  = 1 - precision (proporción de hallazgos
 *                 emitidos que son falsos positivos; 0 si no hubo predicciones)
 */
export function computeMetrics(tp: number, fp: number, fn: number): Metrics {
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1
  const recall = tp + fn > 0 ? tp / (tp + fn) : 1
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0
  const fpRate = tp + fp > 0 ? fp / (tp + fp) : 0
  return { tp, fp, fn, precision, recall, f1, fpRate }
}

export function toPredictedFinding(anomaly: DetectedAnomaly): PredictedFinding {
  return {
    type: anomaly.type,
    amount: Math.round(Math.abs(anomaly.recoverableAmount)),
    title: anomaly.title,
    severity: anomaly.severity,
    confidence: anomaly.confidence,
    merchant: anomaly.evidence?.merchant,
    dates: anomaly.evidence?.dates,
    evidenceAmounts: anomaly.evidence?.amounts,
  }
}

/**
 * Normaliza el buffer de un fixture .pdf.
 *
 * pdf-parse 1.1.4 (pdf.js 1.10.100) falla con "bad XRef entry" cuando recibe
 * un `Buffer` de Node (aunque tenga `byteOffset === 0`) porque el backing
 * ArrayBuffer puede ser el pool de 8 KiB más grande que el archivo. Un
 * `Uint8Array` propio con un ArrayBuffer del tamaño exacto del PDF se parsea de
 * forma determinista. Se mantiene el tipo `Buffer` en la firma porque
 * `PipelineService.run` espera `Buffer`, pero en runtime se pasa el Uint8Array.
 */
export function normalizeFixtureBuffer(format: LabeledFormat, raw: Buffer): Buffer {
  if (format !== 'pdf') return raw
  const copy = new Uint8Array(raw)
  return copy as unknown as Buffer
}

/** Mapea el formato del dataset al `fileType` que espera `CompositeParserAdapter`. */
export function parserFileType(format: LabeledFormat): string {
  if (format === 'pdf') return 'pdf'
  if (format === 'xlsx') return 'spreadsheet'
  return 'csv'
}

export function readFixture(root: string, testCase: LabeledCase): Buffer {
  const raw = readFileSync(join(root, 'benchmarks', 'labeled', 'cartolas', testCase.file))
  return normalizeFixtureBuffer(testCase.format, raw)
}

export async function runLabeledBenchmark(
  options: RunLabeledBenchmarkOptions,
): Promise<BaselineReport> {
  const { manifest, fixturesDir, pipeline, readFixture: customRead } = options
  const read = (testCase: LabeledCase) => {
    if (customRead) return customRead(testCase)
    const raw = readFileSync(join(fixturesDir, testCase.file))
    return normalizeFixtureBuffer(testCase.format, raw)
  }

  const caseResults: CaseResult[] = []
  const matches = new Map<string, MatchResult>()
  const bankOrder = KNOWN_BANKS

  for (const testCase of manifest.cases) {
    const pipelineOptions: PipelineOptions = { fileName: testCase.file }
    let predicted: PredictedFinding[] = []
    let detectedBank = 'desconocido'
    let failed = false
    let error: string | undefined

    try {
      const buffer = read(testCase)
      const result = await pipeline.run(buffer, parserFileType(testCase.format), pipelineOptions)
      if (result.success === false) {
        failed = true
        error = result.error ?? 'Pipeline falló sin mensaje'
      } else {
        detectedBank = result.bank ?? 'desconocido'
        predicted = result.anomalies.map(toPredictedFinding)
      }
    } catch (caught) {
      failed = true
      error = caught instanceof Error ? caught.message : String(caught)
    }

    const match: MatchResult = failed
      ? { tpPairs: [], fp: [], fn: testCase.expected }
      : matchFindings(testCase.expected, predicted)
    matches.set(testCase.id, match)

    caseResults.push({
      id: testCase.id,
      name: testCase.name,
      bank: testCase.bank,
      format: testCase.format,
      file: testCase.file,
      detectedBank,
      detectedBankMatches: detectedBank === testCase.bank,
      expectedCount: testCase.expected.length,
      predictedCount: predicted.length,
      tp: match.tpPairs.length,
      fp: match.fp.length,
      fn: match.fn.length,
      failed,
      error,
      falsePositives: match.fp,
      unmatchedExpected: match.fn,
      predicted,
    })
  }

  const totalTp = caseResults.reduce((sum, item) => sum + item.tp, 0)
  const totalFp = caseResults.reduce((sum, item) => sum + item.fp, 0)
  const totalFn = caseResults.reduce((sum, item) => sum + item.fn, 0)
  const totalMetrics = computeMetrics(totalTp, totalFp, totalFn)

  // Agregado por banco (en el orden canónico de BANKS, solo bancos presentes).
  const banksPresent = bankOrder.filter((bank) =>
    manifest.cases.some((testCase) => testCase.bank === bank),
  )
  const byBank: BankMetrics[] = banksPresent.map((bank) => {
    const items = caseResults.filter((item) => item.bank === bank)
    const tp = items.reduce((sum, item) => sum + item.tp, 0)
    const fp = items.reduce((sum, item) => sum + item.fp, 0)
    const fn = items.reduce((sum, item) => sum + item.fn, 0)
    return {
      bank,
      cases: items.length,
      expected: items.reduce((sum, item) => sum + item.expectedCount, 0),
      predicted: items.reduce((sum, item) => sum + item.predictedCount, 0),
      ...computeMetrics(tp, fp, fn),
    }
  })

  // Agregado por tipo de hallazgo (todos los tipos reales del motor, aunque tengan 0).
  const extraTypes = [
    ...new Set(
      caseResults.flatMap((item) => item.predicted.map((finding) => finding.type)),
    ),
  ].filter((type) => !ANOMALY_TYPES.includes(type as KnownAnomalyType))
  const allTypes = [...ANOMALY_TYPES, ...extraTypes]
  const byType: TypeMetrics[] = allTypes.map((type) => {
    let tp = 0
    let fp = 0
    let fn = 0
    for (const item of caseResults) {
      const match = matches.get(item.id)!
      tp += match.tpPairs.filter((pair) => pair.expected.type === type).length
      fp += match.fp.filter((finding) => finding.type === type).length
      fn += match.fn.filter((expected) => expected.type === type).length
    }
    return {
      type,
      expected: tp + fn,
      predicted: tp + fp,
      ...computeMetrics(tp, fp, fn),
    }
  })

  const formatOrder: LabeledFormat[] = ['csv', 'xlsx', 'pdf']
  const byFormat: FormatMetrics[] = formatOrder.map((format) => {
    const items = caseResults.filter((item) => item.format === format)
    const tp = items.reduce((sum, item) => sum + item.tp, 0)
    const fp = items.reduce((sum, item) => sum + item.fp, 0)
    const fn = items.reduce((sum, item) => sum + item.fn, 0)
    return {
      format,
      cases: items.length,
      expected: items.reduce((sum, item) => sum + item.expectedCount, 0),
      predicted: items.reduce((sum, item) => sum + item.predictedCount, 0),
      ...computeMetrics(tp, fp, fn),
    }
  })

  // Causas de FP: cada FP predicho se clasifica según regla/tipo/evidencia.
  const causeMap = new Map<string, FpCauseSummary>()
  for (const item of caseResults) {
    for (const finding of item.falsePositives) {
      const { cause, explanation } = classifyFpCause(finding)
      const entry = causeMap.get(cause) ?? { cause, count: 0, explanation, examples: [] }
      entry.count += 1
      entry.examples.push({
        caseId: item.id,
        caseName: item.name,
        bank: item.bank,
        type: finding.type,
        amount: finding.amount,
        title: finding.title,
        merchant: finding.merchant,
        dates: finding.dates,
      })
      causeMap.set(cause, entry)
    }
  }
  const fpCauses = [...causeMap.values()].sort(
    (a, b) => b.count - a.count || a.cause.localeCompare(b.cause),
  )
  const top5FpCauses = fpCauses.slice(0, 5)

  const failures = caseResults.filter((item) => item.failed)

  return {
    schemaVersion: 1,
    dataset: {
      name: manifest.name,
      cases: manifest.cases.length,
      expectedFindings: manifest.cases.reduce((sum, testCase) => sum + testCase.expected.length, 0),
      banks: banksPresent,
      formats: {
        csv: manifest.cases.filter((c) => c.format === 'csv').length,
        xlsx: manifest.cases.filter((c) => c.format === 'xlsx').length,
        pdf: manifest.cases.filter((c) => c.format === 'pdf').length,
      },
    },
    methodology: {
      matchingKey: 'type|Math.round(Math.abs(amount))',
      amountToleranceClp: 0,
      dateToleranceDays: 0,
      matching:
        'Emparejamiento greedy uno-a-uno por caso: cada hallazgo esperado consume a lo sumo un hallazgo predicho con el mismo type y monto absoluto redondeado a CLP entero. Los no emparejados son FP (predichos) o FN (esperados).',
      precision: 'TP / (TP + FP); 1 si no hubo predicciones',
      recall: 'TP / (TP + FN); 1 si no hubo hallazgos esperados',
      f1: '2 * precision * recall / (precision + recall); 0 si precision + recall = 0',
      fpRate: 'FP / (TP + FP) = 1 - precision; 0 si no hubo predicciones',
      aiPath:
        'Sin IA: Provider determinístico devuelve { anomalies: [], summary: "", degraded: true }; en producción, si GROQ_API_KEY está ausente GroqAiAdapter lanza al construir el cliente y PipelineService captura la excepción, y si está vacía devuelve degraded. En ambos casos no hay anomalías de IA y corren solo las reglas determinísticas. Este benchmark no ejecuta ninguna llamada de red.',
    },
    totals: {
      ...totalMetrics,
      cases: manifest.cases.length,
      failedCases: failures.length,
      expected: manifest.cases.reduce((sum, testCase) => sum + testCase.expected.length, 0),
      predicted: caseResults.reduce((sum, item) => sum + item.predictedCount, 0),
      detectedBankMismatches: caseResults.filter((item) => !item.detectedBankMatches).length,
    },
    byBank,
    byType,
    byFormat,
    fpCauses,
    top5FpCauses,
    cases: caseResults,
  }
}

const FP_CAUSE_EXPLANATIONS: Record<string, string> = {
  'unknown_charge · descriptor genérico legítimo':
    'Regla 4 (`detectGenericCharges` en src/domain/anomaly-rules.ts): cualquier gasto ≥ $1.000 cuyo texto normalizado empiece con COM/CARGO/COBRO/SERV/FEE/ADM/TRF/TRANSF/TRANSACCION/OPERACION y tenga ≤3 tokens (o sin tokens alfabéticos de ≥4 letras) se emite como `unknown_charge`, aunque sea una clave legítima del banco (TRF 001234, SERVICIO DE AGUA, CARGO POR EMISION).',
  'duplicate_charge · mismo merchantKey y monto dentro de 10 días':
    'Regla 2 (`detectDuplicateCharges`): agrupa por `merchantKey(description)` (primeros 3 tokens no-stopword, sin dígitos) + monto redondeado y clusteriza cargos a ≤10 días. No distingue compras legítimas repetidas del mismo comercio/monto, ni sucursales u operaciones distintas cuyo `merchantKey` colisiona por truncamiento a 3 tokens.',
  'duplicate_commission · comisiones legítimas de operaciones distintas':
    'Regla 1 (`detectDuplicateCommissions`): agrupa por mes + `merchantKey` + `Math.round(|monto|/100)` y marca como duplicadas todas las comisiones del grupo salvo la primera. Los números de operación (OP 1001/OP 1002) se eliminan en `merchantKey`, por lo que dos comisiones legítimas de operaciones distintas se ven idénticas.',
  'duplicate_commission · bucket /100 y tolerancia 1% agrupan montos distintos':
    'Regla 1 (`detectDuplicateCommissions`): la clave de grupo usa `Math.round(|monto|/100)` y luego valida con `amountsClose` (diferencia ≤ max(1, 1% del monto)). Dos comisiones de montos distintos dentro del mismo bucket de $100 y del 1% se tratan como el mismo cobro unitario y se suma como recuperable el monto de la segunda.',
  'installment_error · merchantKey vacío/colisión en venta en cuotas e interés':
    'Regla 3 (`detectInstallmentErrors`): si la descripción de la venta en cuotas no deja tokens (p. ej. "VENTA EN CUOTAS SIN INTERES"), `merchantKey` es "" y la condición `merchant === ""` lo hace coincidir con cualquier interés del mismo mes. Además el emparejamiento exige igualdad exacta de `merchantKey`, por lo que variantes de glosa pueden no emparejar (FN).',
  'incorrect_charge · etiqueta del archivo':
    'Regla 5 (`detectLabeledAnomalies`): solo se emite si el archivo trae tipo_anomalia=COBRO_INCORRECTO; no proviene de una regla automática.',
}

export function classifyFpCause(finding: PredictedFinding): {
  cause: string
  explanation: string
} {
  let cause: string
  if (finding.type === 'unknown_charge') {
    cause = 'unknown_charge · descriptor genérico legítimo'
  } else if (finding.type === 'duplicate_charge') {
    cause = 'duplicate_charge · mismo merchantKey y monto dentro de 10 días'
  } else if (finding.type === 'installment_error') {
    cause = 'installment_error · merchantKey vacío/colisión en venta en cuotas e interés'
  } else if (finding.type === 'duplicate_commission') {
    const distinctAmounts = new Set(finding.evidenceAmounts ?? []).size
    cause =
      distinctAmounts > 1
        ? 'duplicate_commission · bucket /100 y tolerancia 1% agrupan montos distintos'
        : 'duplicate_commission · comisiones legítimas de operaciones distintas'
  } else if (finding.type === 'incorrect_charge') {
    cause = 'incorrect_charge · etiqueta del archivo'
  } else {
    cause = `${finding.type} · otro`
  }
  return {
    cause,
    explanation: FP_CAUSE_EXPLANATIONS[cause] ?? 'Causa no clasificada; revisar regla asociada.',
  }
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`
}

export function renderMarkdown(report: BaselineReport): string {
  const lines: string[] = []
  lines.push('# Línea base de precision / recall / FP por banco y tipo')
  lines.push('')
  lines.push(
    `- **Dataset:** ${report.dataset.name} — ${report.dataset.cases} casos, ${report.dataset.expectedFindings} hallazgos esperados.`,
  )
  lines.push(
    `- **Formatos:** CSV=${report.dataset.formats.csv}, XLSX=${report.dataset.formats.xlsx}, PDF=${report.dataset.formats.pdf}.`,
  )
  lines.push(`- **Bancos cubiertos (${report.dataset.banks.length}):** ${report.dataset.banks.join(', ')}.`)
  lines.push('- **100% sintético / 0 PII real:** todas las filas son inventadas para formato de cartola; sin nombres, RUT, cuentas, tarjetas, teléfonos ni correos reales.')
  lines.push('')
  lines.push('## Metodología')
  lines.push('')
  lines.push(`- **Camino del motor:** ${report.methodology.aiPath}`)
  lines.push(`- **Clave de emparejamiento predicho↔ground truth:** \`${report.methodology.matchingKey}\`.`)
  lines.push(`- **Tolerancia de monto:** ${report.methodology.amountToleranceClp} CLP (montos enteros); **tolerancia de fecha:** no aplica (${report.methodology.dateToleranceDays} días).`)
  lines.push(`- **Matching:** ${report.methodology.matching}`)
  lines.push(`- **Precision:** ${report.methodology.precision}.`)
  lines.push(`- **Recall:** ${report.methodology.recall}.`)
  lines.push(`- **F1:** ${report.methodology.f1}.`)
  lines.push(`- **Tasa de FP:** ${report.methodology.fpRate}.`)
  lines.push('')
  lines.push('## Totales globales')
  lines.push('')
  lines.push('| Casos | Fallidos | Esperados | Predichos | TP | FP | FN | Precision | Recall | F1 | Tasa FP | Desajustes banco detectado |')
  lines.push('|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|')
  const t = report.totals
  lines.push(
    `| ${t.cases} | ${t.failedCases} | ${t.expected} | ${t.predicted} | ${t.tp} | ${t.fp} | ${t.fn} | ${pct(t.precision)} | ${pct(t.recall)} | ${pct(t.f1)} | ${pct(t.fpRate)} | ${t.detectedBankMismatches} |`,
  )
  lines.push('')
  lines.push('## Por banco')
  lines.push('')
  lines.push('| Banco | Casos | Esperados | Predichos | TP | FP | FN | Precision | Recall | F1 | Tasa FP |')
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|')
  for (const row of report.byBank) {
    lines.push(
      `| ${row.bank} | ${row.cases} | ${row.expected} | ${row.predicted} | ${row.tp} | ${row.fp} | ${row.fn} | ${pct(row.precision)} | ${pct(row.recall)} | ${pct(row.f1)} | ${pct(row.fpRate)} |`,
    )
  }
  lines.push('')
  lines.push('## Por tipo de hallazgo')
  lines.push('')
  lines.push('| Tipo | Esperados | Predichos | TP | FP | FN | Precision | Recall | F1 | Tasa FP |')
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|')
  for (const row of report.byType) {
    lines.push(
      `| \`${row.type}\` | ${row.expected} | ${row.predicted} | ${row.tp} | ${row.fp} | ${row.fn} | ${pct(row.precision)} | ${pct(row.recall)} | ${pct(row.f1)} | ${pct(row.fpRate)} |`,
    )
  }
  lines.push('')
  lines.push('## Por formato de archivo')
  lines.push('')
  lines.push('| Formato | Casos | Esperados | Predichos | TP | FP | FN | Precision | Recall | F1 | Tasa FP |')
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|')
  for (const row of report.byFormat) {
    lines.push(
      `| ${row.format} | ${row.cases} | ${row.expected} | ${row.predicted} | ${row.tp} | ${row.fp} | ${row.fn} | ${pct(row.precision)} | ${pct(row.recall)} | ${pct(row.f1)} | ${pct(row.fpRate)} |`,
    )
  }
  lines.push('')
  lines.push('## Top 5 causas de FP')
  lines.push('')
  lines.push('| # | Causa | Ocurrencias | Ejemplo sintético | Explicación técnica |')
  lines.push('|---:|---|---:|---|---|')
  report.top5FpCauses.forEach((cause, index) => {
    const example = cause.examples[0]
    const exampleText = example
      ? `\`${example.caseId}\` (${example.bank}) · \`${example.type}\` $${example.amount.toLocaleString('es-CL')} · ${example.title}`
      : '—'
    lines.push(
      `| ${index + 1} | ${cause.cause} | ${cause.count} | ${exampleText} | ${cause.explanation} |`,
    )
  })
  if (report.top5FpCauses.length === 0) {
    lines.push('| — | Sin falsos positivos en esta corrida | 0 | — | — |')
  }
  lines.push('')
  lines.push('## Casos')
  lines.push('')
  lines.push('| Caso | Banco | Formato | Esperados | Predichos | TP | FP | FN | Banco detectado | Estado |')
  lines.push('|---|---|---|---:|---:|---:|---:|---:|---|---|')
  for (const item of report.cases) {
    const status = item.failed
      ? `FALLÓ: ${item.error ?? 'error'}`
      : item.fp === 0 && item.fn === 0
        ? 'OK'
        : 'DIFERENCIAS'
    lines.push(
      `| \`${item.id}\` | ${item.bank} | ${item.format} | ${item.expectedCount} | ${item.predictedCount} | ${item.tp} | ${item.fp} | ${item.fn} | ${item.detectedBank} | ${status} |`,
    )
  }
  lines.push('')
  return `${lines.join('\n')}\n`
}

export function renderJson(report: BaselineReport): string {
  return `${JSON.stringify(report, null, 2)}\n`
}
