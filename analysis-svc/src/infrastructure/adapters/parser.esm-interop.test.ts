import { describe, it, expect } from 'vitest'
import ExcelJS from 'exceljs'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveExcelJSWorkbook } from './parser'

const analysisSvcRoot = fileURLToPath(new URL('../../..', import.meta.url))

describe('resolveExcelJSWorkbook', () => {
  const FakeWorkbook = class {} as unknown as typeof import('exceljs')['Workbook']

  it('usa Workbook cuando el namespace lo expone en la raíz', () => {
    expect(resolveExcelJSWorkbook({ Workbook: FakeWorkbook })).toBe(FakeWorkbook)
  })

  it('usa default.Workbook cuando el namespace CJS solo lo expone en default', () => {
    expect(resolveExcelJSWorkbook({ default: { Workbook: FakeWorkbook } })).toBe(FakeWorkbook)
  })

  it('falla con un error claro si el namespace no expone Workbook', () => {
    expect(() => resolveExcelJSWorkbook({})).toThrow(/No se pudo resolver Workbook/)
  })
})

describe('parseExcelFile · interop ESM nativo de exceljs', () => {
  // Vitest sintetiza exports nombrados de módulos CJS, así que `await import('exceljs')`
  // dentro de vitest expone `Workbook` en la raíz aunque Node ESM nativo no lo haga.
  // Este test ejecuta el parser en un proceso `node` plano para reproducir el path de
  // producción (dist/index.js) y garantiza el interop real.
  it('parsea un .xlsx real en un proceso Node ESM sin la interop CJS de Vitest', async () => {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('Movimientos')
    sheet.addRow(['Fecha', 'Descripción', 'Monto', 'Tipo'])
    sheet.addRow(['01/03/2024', 'COMPRA SUPERMERCADO', -45900, 'Cargo'])
    sheet.addRow(['02/03/2024', 'ABONO SUELDO', 1200000, 'Abono'])
    sheet.addRow(['03/03/2024', 'COMISION MANTENCION', -8900, 'Cargo'])

    const buffer = (await workbook.xlsx.writeBuffer()) as unknown as ArrayBuffer

    const dir = await mkdtemp(join(tmpdir(), 'parser-esm-interop-'))
    const fixturePath = join(dir, 'cartola.xlsx')
    await writeFile(fixturePath, Buffer.from(buffer))

    try {
      const script = `
        import { readFileSync } from 'node:fs'
        const namespace = await import('exceljs')
        const shape = {
          rootWorkbook: typeof namespace.Workbook,
          defaultWorkbook: typeof namespace.default?.Workbook,
        }
        const { parseExcelFile } = await import('./src/infrastructure/adapters/parser.ts')
        const bytes = readFileSync(process.argv[1])
        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
        const transactions = await parseExcelFile(buffer)
        process.stdout.write(JSON.stringify({ shape, transactions }))
      `
      const result = spawnSync(
        process.execPath,
        ['--import', 'tsx', '--input-type=module', '-e', script, fixturePath],
        { cwd: analysisSvcRoot, encoding: 'utf-8' }
      )

      expect(result.status, result.stderr).toBe(0)
      expect(result.stderr).toBe('')

      const { shape, transactions } = JSON.parse(result.stdout) as {
        shape: { rootWorkbook: string; defaultWorkbook: string }
        transactions: Array<{ date: string; description: string; amount: number; type: string }>
      }

      // Forma real del namespace CJS de exceljs bajo Node ESM: sin Workbook en la raíz.
      expect(shape.rootWorkbook).toBe('undefined')
      expect(shape.defaultWorkbook).toBe('function')

      expect(transactions).toHaveLength(3)
      expect(transactions[0]).toMatchObject({
        date: '2024-03-01',
        description: 'COMPRA SUPERMERCADO',
        amount: -45900,
        type: 'debit',
      })
      expect(transactions[1]).toMatchObject({
        date: '2024-03-02',
        description: 'ABONO SUELDO',
        amount: 1200000,
        type: 'credit',
      })
      expect(transactions[2]).toMatchObject({
        date: '2024-03-03',
        description: 'COMISION MANTENCION',
        amount: -8900,
        type: 'debit',
      })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
