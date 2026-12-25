import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parsePDFFile } from './parser'

const analysisSvcRoot = fileURLToPath(new URL('../../..', import.meta.url))

const PDF_LINES = [
  '01/03/2024  COMPRA SUPERMERCADO  -45.900',
  '02/03/2024  ABONO SUELDO  1.200.000',
  '03/03/2024  COMISION MANTENCION  -8.900',
]

const EXPECTED_TRANSACTIONS = [
  { date: '2024-03-01', description: 'COMPRA SUPERMERCADO', amount: -45900, type: 'debit' },
  { date: '2024-03-02', description: 'ABONO SUELDO', amount: 1200000, type: 'credit' },
  { date: '2024-03-03', description: 'COMISION MANTENCION', amount: -8900, type: 'debit' },
]

/** Genera en memoria un PDF 1.4 mínimo con texto extraíble (Helvetica). */
function buildPdf(lines: string[]): Uint8Array {
  const content = lines.map((line) => `(${line}) Tj T*`).join('\n')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\nBT /F1 10 Tf 50 750 Td 14 TL\n${content}\nET\nendstream`,
  ]

  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'))
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`
  })

  const xrefOffset = Buffer.byteLength(pdf, 'latin1')
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`

  return new Uint8Array(Buffer.from(pdf, 'latin1'))
}

/** Buffer estándar sobre los bytes del PDF. */
function standardBuffer(pdf: Uint8Array): Buffer {
  return Buffer.from(pdf)
}

/** Vista de Buffer con byteOffset != 0 sobre un ArrayBuffer mayor con basura. */
function offsetViewBuffer(pdf: Uint8Array): Buffer {
  const backing = new ArrayBuffer(pdf.byteLength + 4096)
  const backingBytes = new Uint8Array(backing)
  backingBytes.fill(0x41)
  backingBytes.set(pdf, 137)
  return Buffer.from(backing, 137, pdf.byteLength)
}

/** Buffer asignado desde el pool interno de Node (tamaño pequeño, < 4 KiB). */
function pooledBuffer(pdf: Uint8Array): Buffer {
  const pooled = Buffer.allocUnsafe(pdf.byteLength)
  pooled.set(pdf)
  return pooled
}

describe('parsePDFFile · normalización de Buffer de Node para pdf-parse', () => {
  const pdf = buildPdf(PDF_LINES)

  it('parsea un PDF desde un Buffer estándar', async () => {
    const buffer = standardBuffer(pdf)
    const transactions = await parsePDFFile(buffer)
    expect(transactions).toHaveLength(3)
    expect(transactions.map(({ date, description, amount, type }) => ({
      date, description, amount, type,
    }))).toEqual(EXPECTED_TRANSACTIONS)
  })

  it('parsea un PDF desde un Buffer con byteOffset != 0 sobre un ArrayBuffer mayor', async () => {
    const buffer = offsetViewBuffer(pdf)
    expect(buffer.byteOffset).toBe(137)
    expect(buffer.byteLength).toBe(pdf.byteLength)
    expect(buffer.buffer.byteLength).toBeGreaterThan(buffer.byteLength)

    const transactions = await parsePDFFile(buffer)
    expect(transactions).toHaveLength(3)
    expect(transactions.map(({ date, description, amount, type }) => ({
      date, description, amount, type,
    }))).toEqual(EXPECTED_TRANSACTIONS)
  })

  it('parsea un PDF desde un Buffer del pool de Node', async () => {
    const buffer = pooledBuffer(pdf)
    expect(buffer.byteOffset).not.toBe(0)
    expect(buffer.buffer.byteLength).toBeGreaterThan(buffer.byteLength)

    const transactions = await parsePDFFile(buffer)
    expect(transactions).toHaveLength(3)
    expect(transactions.map(({ date, description, amount, type }) => ({
      date, description, amount, type,
    }))).toEqual(EXPECTED_TRANSACTIONS)
  })

  it('mantiene el límite de 10MB antes de copiar el buffer', async () => {
    const oversized = Buffer.alloc(10 * 1024 * 1024 + 1)
    await expect(parsePDFFile(oversized)).rejects.toThrow(/Archivo demasiado grande/)
  })

  it('parsea los 3 tipos de Buffer en un proceso Node ESM nativo (sin la interop CJS de Vitest)', () => {
    const pdfBase64 = Buffer.from(pdf).toString('base64')
    const script = `
      import { parsePDFFile } from './src/infrastructure/adapters/parser.ts'

      const pdf = new Uint8Array(Buffer.from(process.argv[1], 'base64'))
      const backing = new ArrayBuffer(pdf.byteLength + 4096)
      const backingBytes = new Uint8Array(backing)
      backingBytes.fill(0x41)
      backingBytes.set(pdf, 137)
      const pooled = Buffer.allocUnsafe(pdf.byteLength)
      pooled.set(pdf)

      const cases = {
        standard: Buffer.from(pdf),
        offset: Buffer.from(backing, 137, pdf.byteLength),
        pooled,
      }

      const output = {}
      for (const [name, buffer] of Object.entries(cases)) {
        const transactions = await parsePDFFile(buffer)
        output[name] = {
          byteOffset: buffer.byteOffset,
          backingByteLength: buffer.buffer.byteLength,
          transactions: transactions.map(({ date, description, amount, type }) => ({
            date, description, amount, type,
          })),
        }
      }

      process.stdout.write(JSON.stringify(output))
    `
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', script, pdfBase64],
      { cwd: analysisSvcRoot, encoding: 'utf-8' }
    )

    expect(result.status, result.stderr).toBe(0)
    expect(result.stderr).toBe('')

    const output = JSON.parse(result.stdout) as Record<string, {
      byteOffset: number
      backingByteLength: number
      transactions: Array<{ date: string; description: string; amount: number; type: string }>
    }>

    expect(output.offset.byteOffset).toBe(137)
    expect(output.offset.backingByteLength).toBeGreaterThan(pdf.byteLength)
    expect(output.pooled.byteOffset).not.toBe(0)
    expect(output.pooled.backingByteLength).toBeGreaterThan(pdf.byteLength)

    for (const name of ['standard', 'offset', 'pooled']) {
      expect(output[name].transactions).toEqual(EXPECTED_TRANSACTIONS)
    }
  })
})
