import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ExcelJS from 'exceljs'

/**
 * Genera los fixtures sintéticos del set etiquetado a partir de
 * `benchmarks/labeled/manifest.json` (única fuente de verdad: filas + ground truth).
 *
 * Uso:
 *   npm run benchmark:baseline:fixtures
 *
 * Formatos:
 *   - csv:  texto UTF-8, columnas `id_transaccion,fecha,descripcion,monto` + columnas
 *           opcionales de etiquetado si el caso las usa.
 *   - xlsx: generado con exceljs (ZIP real, no CSV renombrado).
 *   - pdf:  PDF 1.4 mínimo con una capa de texto Helvetica (sin OCR ni red) que el
 *           parser real `parsePDFFile` (pdf-parse) extrae de forma determinista.
 */

interface ManifestRow {
  id: string
  date: string
  description: string
  amount: number
  tipo_anomalia?: string
  id_transaccion_referencia?: string
  motivo_reclamo?: string
}

interface ManifestCase {
  id: string
  bank: string
  format: 'csv' | 'xlsx' | 'pdf'
  file: string
  rows: ManifestRow[]
}

interface Manifest {
  cases: ManifestCase[]
}

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const manifestPath = join(root, 'benchmarks', 'labeled', 'manifest.json')
const outputDir = join(root, 'benchmarks', 'labeled', 'cartolas')

const LABEL_COLUMNS = [
  'tipo_anomalia',
  'id_transaccion_referencia',
  'motivo_reclamo',
] as const

function hasLabelColumns(rows: ManifestRow[]): boolean {
  return rows.some((row) => LABEL_COLUMNS.some((column) => (row[column] ?? '').trim() !== ''))
}

function asciiUpper(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
}

function csvEscape(value: string | number): string {
  const text = String(value)
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`
  return text
}

function buildCsv(rows: ManifestRow[]): string {
  const labeled = hasLabelColumns(rows)
  const headers = ['id_transaccion', 'fecha', 'descripcion', 'monto']
  if (labeled) headers.push(...LABEL_COLUMNS)
  const lines = [headers.join(',')]
  for (const row of rows) {
    const values: Array<string | number> = [row.id, row.date, row.description, row.amount]
    if (labeled) {
      values.push(
        row.tipo_anomalia ?? '',
        row.id_transaccion_referencia ?? '',
        row.motivo_reclamo ?? '',
      )
    }
    lines.push(values.map(csvEscape).join(','))
  }
  return `${lines.join('\n')}\n`
}

async function buildXlsx(rows: ManifestRow[]): Promise<Buffer> {
  const labeled = hasLabelColumns(rows)
  const headers = ['id_transaccion', 'fecha', 'descripcion', 'monto']
  if (labeled) headers.push(...LABEL_COLUMNS)

  const workbook = new ExcelJS.Workbook()
  // Fechas fijas para que la generación sea reproducible (metadata ZIP estable).
  workbook.created = new Date('2026-01-01T00:00:00Z')
  workbook.modified = new Date('2026-01-01T00:00:00Z')
  const sheet = workbook.addWorksheet('Movimientos')
  sheet.addRow(headers)
  for (const row of rows) {
    const values: Array<string | number> = [row.id, row.date, row.description, row.amount]
    if (labeled) {
      values.push(
        row.tipo_anomalia ?? '',
        row.id_transaccion_referencia ?? '',
        row.motivo_reclamo ?? '',
      )
    }
    sheet.addRow(values)
  }
  const buffer = await workbook.xlsx.writeBuffer()
  return Buffer.from(buffer as ArrayBuffer)
}

function pdfEscape(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
}

function formatPdfAmount(amount: number): string {
  const sign = amount < 0 ? '-' : ''
  const digits = Math.abs(Math.round(amount))
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${sign}${digits}`
}

/**
 * PDF 1.4 mínimo con una línea de texto por transacción.
 * El parser real (`parsePDFText`) espera: "DD/MM/YYYY  DESCRIPCION  MONTO".
 */
function buildPdf(bank: string, rows: ManifestRow[]): Buffer {
  const lines = [
    `CARTOLA SINTETICA ${asciiUpper(bank)}`,
    ...rows.map((row) => `${row.date}  ${row.description}  ${formatPdfAmount(row.amount)}`),
  ]
  const content =
    'BT /F1 10 Tf 50 750 Td 14 TL\n' +
    lines.map((line) => `(${pdfEscape(line)}) Tj T*`).join('\n') +
    '\nET'

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ]

  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((object, index) => {
    offsets.push(out.length)
    out += `${index + 1} 0 obj\n${object}\nendobj\n`
  })
  const xrefOffset = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

async function main() {
  const manifest: Manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  mkdirSync(outputDir, { recursive: true })

  for (const testCase of manifest.cases) {
    const target = join(outputDir, testCase.file)
    if (testCase.format === 'csv') {
      writeFileSync(target, buildCsv(testCase.rows), 'utf8')
    } else if (testCase.format === 'xlsx') {
      writeFileSync(target, await buildXlsx(testCase.rows))
    } else if (testCase.format === 'pdf') {
      writeFileSync(target, buildPdf(testCase.bank, testCase.rows))
    } else {
      throw new Error(`Formato no soportado en ${testCase.id}: ${String(testCase.format)}`)
    }
  }

  console.log(`Fixtures generados: ${manifest.cases.length} en ${outputDir}`)
}

main().catch((error) => {
  console.error('Error generando fixtures:', error)
  process.exit(1)
})
