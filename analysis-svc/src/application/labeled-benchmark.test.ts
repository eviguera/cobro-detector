import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CompositeParserAdapter } from '../infrastructure/adapters/composite-parser.adapter.js'
import { PipelineService } from '../domain/pipeline.service.js'
import { GroqAiAdapter } from '../infrastructure/adapters/groq-ai.adapter.js'
import {
  ANOMALY_TYPES,
  KNOWN_BANKS,
  SUPPORTED_FORMATS,
  classifyFpCause,
  computeMetrics,
  deterministicAiProvider,
  findingKey,
  loadManifest,
  matchFindings,
  normalizeFixtureBuffer,
  parserFileType,
  readFixture,
  renderJson,
  renderMarkdown,
  runLabeledBenchmark,
  validateManifest,
  type ExpectedFinding,
  type LabeledManifest,
  type PredictedFinding,
} from './labeled-benchmark.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')
const manifest = loadManifest(root)

const PII_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'email', regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
  { name: 'rut', regex: /\b\d{1,2}\.?\d{3}\.?\d{3}-?[\dkK]\b/ },
  { name: 'telefono', regex: /\+?56[\s-]?9\d{8}/ },
  { name: 'tarjeta', regex: /\b(?:\d[ -]?){13,19}\b/ },
]

function manifestToIso(date: string): string {
  const [day, month, year] = date.split('/')
  return `${year}-${month}-${day}`
}

function scanPii(label: string, text: string): string[] {
  const hits: string[] = []
  for (const { name, regex } of PII_PATTERNS) {
    const match = text.match(regex)
    if (match) hits.push(`${label}: patrón ${name} => ${match[0]}`)
  }
  if (text.includes('@')) hits.push(`${label}: contiene @`)
  if (/https?:\/\//i.test(text)) hits.push(`${label}: contiene URL`)
  return hits
}

function predicted(type: string, amount: number): PredictedFinding {
  return { type, amount, title: `${type} ${amount}`, severity: 'high', confidence: 80 }
}

describe('set etiquetado · integridad del manifiesto y ground truth', () => {
  it('el manifiesto es válido y cubre 40 casos, 10 bancos, 3 formatos y los 5 tipos reales del motor', () => {
    expect(validateManifest(manifest)).toEqual([])
    expect(manifest.synthetic).toBe(true)
    expect(manifest.cases).toHaveLength(40)

    const ids = new Set(manifest.cases.map((item) => item.id))
    expect(ids.size).toBe(40)
    const files = new Set(manifest.cases.map((item) => item.file))
    expect(files.size).toBe(40)

    const banks = [...new Set(manifest.cases.map((item) => item.bank))]
    expect(banks.sort()).toEqual([...KNOWN_BANKS].sort())
    const formats = new Set(manifest.cases.map((item) => item.format))
    expect(formats).toEqual(new Set(SUPPORTED_FORMATS))
    expect(manifest.cases.filter((item) => item.format === 'csv')).toHaveLength(26)
    expect(manifest.cases.filter((item) => item.format === 'xlsx')).toHaveLength(8)
    expect(manifest.cases.filter((item) => item.format === 'pdf')).toHaveLength(6)

    const expectedTypes = new Set(
      manifest.cases.flatMap((item) => item.expected.map((finding) => finding.type)),
    )
    expect([...expectedTypes].sort()).toEqual([...ANOMALY_TYPES].sort())
    expect(manifest.cases.reduce((sum, item) => sum + item.expected.length, 0)).toBe(40)
  })

  it('detecta manifiestos inválidos (ids duplicados, banco/tipo/formato/monto/ruta)', () => {
    const broken = structuredClone(manifest) as LabeledManifest
    broken.cases[1].id = broken.cases[0].id
    broken.cases[2].bank = 'Banco Inexistente'
    broken.cases[3].format = 'docx' as never
    broken.cases[4].file = 'otra-ruta.csv'
    broken.cases[5].expected = [{ type: 'tipo_inventado', amount: 0 }]

    const errors = validateManifest(broken)
    expect(errors.some((error) => /duplicado/.test(error))).toBe(true)
    expect(errors.some((error) => /banco desconocido/.test(error))).toBe(true)
    expect(errors.some((error) => /formato inválido/.test(error))).toBe(true)
    expect(errors.some((error) => /no debe contener rutas|debe ser/.test(error))).toBe(true)
    expect(errors.some((error) => /tipo inválido/.test(error))).toBe(true)
    expect(errors.some((error) => /monto inválido/.test(error))).toBe(true)
  })

  it('los 40 fixtures existen en disco, son 100% sintéticos, 0 PII real y coinciden con sus filas', async () => {
    const adapter = new CompositeParserAdapter()
    const piiHits: string[] = []

    for (const testCase of manifest.cases) {
      const rawPath = join(root, 'benchmarks', 'labeled', 'cartolas', testCase.file)
      expect(() => readFileSync(rawPath)).not.toThrow()
      expect(testCase.file.endsWith(`.${testCase.format}`)).toBe(true)

      // Formato real en disco: CSV texto, XLSX ZIP (PK), PDF (%PDF).
      const raw = readFileSync(rawPath)
      if (testCase.format === 'xlsx') {
        expect(raw[0]).toBe(0x50)
        expect(raw[1]).toBe(0x4b)
      } else if (testCase.format === 'pdf') {
        expect(raw.subarray(0, 5).toString('latin1')).toBe('%PDF-')
        const normalized = normalizeFixtureBuffer('pdf', raw)
        expect(normalized.byteOffset).toBe(0)
        expect(normalized.byteLength).toBe(raw.byteLength)
      } else {
        const text = raw.toString('utf8')
        expect(text.split('\n')[0].startsWith('id_transaccion,fecha,descripcion,monto')).toBe(true)
      }

      // PII en texto plano CSV y en strings del manifiesto. Para XLSX y PDF el
      // contenido visible se valida sobre las transacciones parseadas (abajo),
      // evitando falsos positivos con los números estructurales del contenedor.
      if (testCase.format === 'csv') {
        piiHits.push(...scanPii(`${testCase.file} (raw)`, raw.toString('utf8')))
      }
      piiHits.push(...scanPii(`${testCase.id}.name`, testCase.name))
      piiHits.push(...scanPii(`${testCase.id}.summary`, testCase.summary ?? ''))

      for (const [index, row] of testCase.rows.entries()) {
        const label = `${testCase.id}.rows[${index}]`
        expect(row.description).toMatch(/^[A-Z0-9 .,/-]+$/)
        piiHits.push(...scanPii(`${label}.description`, row.description))
        if (row.motivo_reclamo) {
          piiHits.push(...scanPii(`${label}.motivo_reclamo`, row.motivo_reclamo))
        }
      }

      // Parseo real con CompositeParserAdapter: filas y banco detectado.
      const buffer = readFixture(root, testCase)
      const transactions = await adapter.parseTransactions(buffer, parserFileType(testCase.format))
      expect(transactions, `${testCase.id}: filas parseadas`).toHaveLength(testCase.rows.length)

      for (const [index, row] of testCase.rows.entries()) {
        const tx = transactions[index]
        expect(tx.date, `${testCase.id} row ${index} date`).toBe(manifestToIso(row.date))
        expect(tx.description, `${testCase.id} row ${index} description`).toBe(row.description)
        expect(tx.amount, `${testCase.id} row ${index} amount`).toBe(row.amount)
        if (row.tipo_anomalia) {
          expect(tx.tipoAnomalia, `${testCase.id} row ${index} tipo_anomalia`).toBe(
            row.tipo_anomalia.toUpperCase(),
          )
        }
        piiHits.push(...scanPii(`${testCase.id}.parsed[${index}]`, tx.description))
      }

      expect(adapter.detectBank(transactions), `${testCase.id}: banco detectado`).toBe(testCase.bank)

      if (testCase.id === 'estado-01') {
        // En CSV el parser resuelve IDs originales a IDs generados.
        expect(transactions[0].idTransaccionReferencia).toBe(transactions[1].id)
      }
    }

    expect(piiHits).toEqual([])
  })
})

describe('métricas · matching y cálculo precision/recall/F1', () => {
  it('empareja uno-a-uno por (type, monto redondeado): TP, FP y FN a mano', () => {
    const expected: ExpectedFinding[] = [
      { type: 'duplicate_charge', amount: 10000 },
      { type: 'unknown_charge', amount: 3000 },
      { type: 'duplicate_commission', amount: 5000 },
    ]
    const predictions: PredictedFinding[] = [
      predicted('duplicate_charge', 10000), // TP
      predicted('unknown_charge', 3000), // TP
      predicted('unknown_charge', 3000), // FP (excedente)
      predicted('installment_error', 4000), // FP (tipo/monto no esperados)
    ]

    const result = matchFindings(expected, predictions)

    expect(result.tpPairs).toHaveLength(2)
    expect(result.tpPairs[0].expected).toEqual(expected[0])
    expect(result.tpPairs[1].expected).toEqual(expected[1])
    expect(result.fp.map((item) => findingKey(item))).toEqual([
      'unknown_charge|3000',
      'installment_error|4000',
    ])
    expect(result.fn).toEqual([expected[2]])

    const metrics = computeMetrics(2, 2, 1)
    expect(metrics.tp).toBe(2)
    expect(metrics.fp).toBe(2)
    expect(metrics.fn).toBe(1)
    expect(metrics.precision).toBeCloseTo(0.5, 12)
    expect(metrics.recall).toBeCloseTo(2 / 3, 12)
    expect(metrics.f1).toBeCloseTo(4 / 7, 12)
    expect(metrics.fpRate).toBeCloseTo(0.5, 12)
  })

  it('redondea montos a CLP entero y no tolera diferencias de $1', () => {
    expect(findingKey({ type: 'unknown_charge', amount: 2999.6 })).toBe('unknown_charge|3000')
    expect(findingKey({ type: 'unknown_charge', amount: -3000 })).toBe('unknown_charge|3000')

    const match = matchFindings(
      [{ type: 'unknown_charge', amount: 3000 }],
      [predicted('unknown_charge', 2999)],
    )
    expect(match.tpPairs).toHaveLength(0)
    expect(match.fp).toHaveLength(1)
    expect(match.fn).toHaveLength(1)

    const rounded = matchFindings(
      [{ type: 'unknown_charge', amount: 3000 }],
      [predicted('unknown_charge', 2999.6)],
    )
    expect(rounded.tpPairs).toHaveLength(1)
  })

  it('un hallazgo esperado consume a lo sumo un predicho (el extra es FP)', () => {
    const result = matchFindings(
      [{ type: 'duplicate_charge', amount: 15990 }],
      [predicted('duplicate_charge', 15990), predicted('duplicate_charge', 15990)],
    )
    expect(result.tpPairs).toHaveLength(1)
    expect(result.fp).toHaveLength(1)
    expect(result.fn).toHaveLength(0)
  })

  it('fórmulas y convenciones en bordes: sin predicciones, sin esperados y todo FP', () => {
    expect(computeMetrics(0, 0, 0)).toEqual({
      tp: 0,
      fp: 0,
      fn: 0,
      precision: 1,
      recall: 1,
      f1: 1,
      fpRate: 0,
    })
    expect(computeMetrics(0, 0, 2)).toEqual({
      tp: 0,
      fp: 0,
      fn: 2,
      precision: 1,
      recall: 0,
      f1: 0,
      fpRate: 0,
    })
    expect(computeMetrics(0, 3, 0)).toEqual({
      tp: 0,
      fp: 3,
      fn: 0,
      precision: 0,
      recall: 1,
      f1: 0,
      fpRate: 1,
    })
    const metrics = computeMetrics(3, 1, 1)
    expect(metrics.precision).toBe(0.75)
    expect(metrics.recall).toBe(0.75)
    expect(metrics.f1).toBe(0.75)
    expect(metrics.fpRate).toBe(0.25)
  })

  it('clasifica las causas de FP usando tipo y evidencia de montos', () => {
    expect(classifyFpCause(predicted('unknown_charge', 1000)).cause).toContain('unknown_charge')
    expect(classifyFpCause(predicted('duplicate_charge', 1000)).cause).toContain('duplicate_charge')
    expect(classifyFpCause(predicted('installment_error', 1000)).cause).toContain(
      'installment_error',
    )
    expect(classifyFpCause(predicted('incorrect_charge', 1000)).cause).toContain(
      'incorrect_charge',
    )

    const sameAmounts = {
      ...predicted('duplicate_commission', 12000),
      evidenceAmounts: [12000, 12000],
    }
    expect(classifyFpCause(sameAmounts).cause).toContain('comisiones legítimas')

    const differentAmounts = {
      ...predicted('duplicate_commission', 5049),
      evidenceAmounts: [5000, 5049],
    }
    expect(classifyFpCause(differentAmounts).cause).toContain('bucket /100')
  })
})

describe('runner de línea base · corrida de humo con el pipeline real', () => {
  it('produce métricas consistentes con el ground truth y salida determinista', async () => {
    const adapter = new CompositeParserAdapter()
    const pipeline = new PipelineService(deterministicAiProvider, adapter)
    const fixturesDir = join(root, 'benchmarks', 'labeled', 'cartolas')

    const start = performance.now()
    const report = await runLabeledBenchmark({ manifest, fixturesDir, pipeline })
    const elapsedMs = performance.now() - start
    // La corrida de humo debe ser rápida para no inflar la suite.
    expect(elapsedMs).toBeLessThan(15000)

    expect(report.totals.cases).toBe(40)
    expect(report.totals.failedCases).toBe(0)
    expect(report.totals.detectedBankMismatches).toBe(0)
    expect(report.totals.expected).toBe(40)
    expect(report.totals.tp + report.totals.fn).toBe(report.totals.expected)
    expect(report.totals.tp + report.totals.fp).toBe(report.totals.predicted)
    expect(report.totals.fp).toBe(
      report.fpCauses.reduce((sum, cause) => sum + cause.count, 0),
    )

    const recomputed = computeMetrics(report.totals.tp, report.totals.fp, report.totals.fn)
    expect(report.totals.precision).toBe(recomputed.precision)
    expect(report.totals.recall).toBe(recomputed.recall)
    expect(report.totals.f1).toBe(recomputed.f1)
    expect(report.totals.fpRate).toBe(recomputed.fpRate)

    expect(report.byBank).toHaveLength(10)
    expect(report.byBank.reduce((sum, row) => sum + row.tp, 0)).toBe(report.totals.tp)
    expect(report.byBank.reduce((sum, row) => sum + row.fp, 0)).toBe(report.totals.fp)
    expect(report.byBank.reduce((sum, row) => sum + row.fn, 0)).toBe(report.totals.fn)
    expect(report.byType.map((row) => row.type)).toEqual([...ANOMALY_TYPES])
    expect(report.byType.reduce((sum, row) => sum + row.tp, 0)).toBe(report.totals.tp)
    expect(report.byType.reduce((sum, row) => sum + row.fp, 0)).toBe(report.totals.fp)
    expect(report.byType.reduce((sum, row) => sum + row.fn, 0)).toBe(report.totals.fn)
    expect(report.byFormat.reduce((sum, row) => sum + row.tp, 0)).toBe(report.totals.tp)

    // Baseline actual tras reducir los FP/FN del Item #18: 40/40 esperados
    // emparejados sin hallazgos extra (los anclas otrora FP/FN del baseline
    // viejo ahora son casos limpios o TP exactos).
    expect(report.totals).toMatchObject({
      cases: 40,
      failedCases: 0,
      expected: 40,
      predicted: 40,
      tp: 40,
      fp: 0,
      fn: 0,
      precision: 1,
      recall: 1,
      f1: 1,
      fpRate: 0,
    })
    expect(report.fpCauses).toHaveLength(0)

    const byId = new Map(report.cases.map((item) => [item.id, item]))
    expect(byId.get('santander-01')).toMatchObject({ tp: 2, fp: 0, fn: 0, failed: false })
    expect(byId.get('bci-02')).toMatchObject({ tp: 1, fp: 0, fn: 0, format: 'pdf' })
    expect(byId.get('estado-02')).toMatchObject({ tp: 1, fp: 0, fn: 0, format: 'pdf' })
    expect(byId.get('santander-04')).toMatchObject({ tp: 0, fp: 0, fn: 0 })
    expect(byId.get('chile-04')).toMatchObject({ tp: 0, fp: 0, fn: 0 })
    expect(byId.get('chile-03')).toMatchObject({ tp: 1, fp: 0, fn: 0 })
    expect(byId.get('scotiabank-03')).toMatchObject({ tp: 1, fp: 0, fn: 0 })

    expect(report.top5FpCauses).toHaveLength(0)
    for (const cause of report.fpCauses) {
      expect(cause.explanation.length).toBeGreaterThan(20)
      expect(cause.examples.length).toBeGreaterThan(0)
    }

    const markdown = renderMarkdown(report)
    expect(markdown).toContain('## Totales globales')
    expect(markdown).toContain('## Por banco')
    expect(markdown).toContain('## Por tipo de hallazgo')
    expect(markdown).toContain('## Top 5 causas de FP')
    expect(markdown).toContain('| 40 | 0 | 40 |')

    const json = renderJson(report)
    expect(json).not.toContain(root)
    expect(() => JSON.parse(json)).not.toThrow()

    // Segunda corrida: mismo JSON byte a byte (sin timestamps ni IDs aleatorios).
    const report2 = await runLabeledBenchmark({ manifest, fixturesDir, pipeline })
    expect(renderJson(report2)).toBe(json)
  })

  it('el provider determinístico no depende de GROQ_API_KEY y equivale al degradado del adapter real', async () => {
    expect(await deterministicAiProvider.analyze([], 'BCI')).toEqual({
      anomalies: [],
      summary: '',
      degraded: true,
    })

    // GroqAiAdapter con GROQ_API_KEY vacía devuelve degraded sin llamar a la red.
    const previous = process.env.GROQ_API_KEY
    process.env.GROQ_API_KEY = ''
    try {
      const result = await new GroqAiAdapter().analyze([], 'BCI')
      expect(result.anomalies).toEqual([])
      expect(result.summary).toBe('')
      expect(result.degraded).toBe(true)
    } finally {
      if (previous === undefined) delete process.env.GROQ_API_KEY
      else process.env.GROQ_API_KEY = previous
    }
  })
})
