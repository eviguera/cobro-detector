import { describe, it, expect } from 'vitest'
import ExcelJS from 'exceljs'
import { detectBank, parseCSVLine, parseExcelFile, parsePDFFile } from './parser'

describe('detectBank', () => {
  it('detects Santander by keyword in filename', () => {
    expect(detectBank('extracto_santander_marzo.pdf')).toBe('Banco Santander')
  })

  it('detects BCI by keyword in filename', () => {
    expect(detectBank('cartola_bci_2024.xlsx')).toBe('BCI')
  })

  it('detects Banco de Chile by keyword in filename', () => {
    expect(detectBank('movimientos_chile_ene.csv')).toBe('Banco de Chile')
  })

  it('detects BancoEstado by keyword in filename', () => {
    expect(detectBank('banco_estado_resumen.pdf')).toBe('BancoEstado')
  })

  it('detects Itaú with accented keyword', () => {
    expect(detectBank('itaú_cartola.csv')).toBe('Itaú')
  })

  it('detects Itaú without accent', () => {
    expect(detectBank('itau_cartola.csv')).toBe('Itaú')
  })

  it('detects Scotiabank by full name', () => {
    expect(detectBank('scotiabank_extracto.xlsx')).toBe('Scotiabank')
  })

  it('detects Scotiabank by short name', () => {
    expect(detectBank('scotia_cartola.pdf')).toBe('Scotiabank')
  })

  it('detects Banco Security', () => {
    expect(detectBank('security_cartola.csv')).toBe('Banco Security')
  })

  it('detects Banco Falabella', () => {
    expect(detectBank('falabella_extracto.pdf')).toBe('Banco Falabella')
  })

  it('detects Banco Ripley', () => {
    expect(detectBank('ripley_cartola.csv')).toBe('Banco Ripley')
  })

  it('returns desconocido for unmatched input', () => {
    expect(detectBank('archivo_sin_banco.pdf')).toBe('desconocido')
  })

  it('searches content string when filename does not match', () => {
    expect(detectBank('report.pdf', 'Este es un extracto del banco estado')).toBe('BancoEstado')
  })

  it('is case insensitive', () => {
    expect(detectBank('SANTANDER_CARTOLA.pdf')).toBe('Banco Santander')
    expect(detectBank('BCI_2024.csv')).toBe('BCI')
  })
})

describe('parseCSVLine', () => {
  it('splits a simple CSV line by commas', () => {
    expect(parseCSVLine('a,b,c')).toEqual(['a', 'b', 'c'])
  })

  it('handles quoted fields with commas inside', () => {
    expect(parseCSVLine('1,"text, with comma",3')).toEqual(['1', 'text, with comma', '3'])
  })

  it('handles escaped double quotes inside quoted fields', () => {
    expect(parseCSVLine('1,"text ""quoted"" here",3')).toEqual(['1', 'text "quoted" here', '3'])
  })

  it('handles empty fields at start', () => {
    expect(parseCSVLine(',b,c')).toEqual(['', 'b', 'c'])
  })

  it('handles empty fields at end', () => {
    expect(parseCSVLine('a,b,')).toEqual(['a', 'b', ''])
  })

  it('handles single field without comma', () => {
    expect(parseCSVLine('onlyfield')).toEqual(['onlyfield'])
  })

  it('handles empty line', () => {
    expect(parseCSVLine('')).toEqual([''])
  })

  it('handles quoted field with spaces outside quotes', () => {
    expect(parseCSVLine('a, "b", c')).toEqual(['a', ' b', ' c'])
  })

  it('handles multiple quoted fields', () => {
    expect(parseCSVLine('"hello","world, foo","bar"')).toEqual(['hello', 'world, foo', 'bar'])
  })

  it('handles conjoined quoted fields with no separator gaps', () => {
    expect(parseCSVLine('"a","b","c"')).toEqual(['a', 'b', 'c'])
  })
})

describe('parseExcelFile', () => {
  // exceljs es CJS y bajo Node ESM el namespace de `import()` expone la librería
  // en `.default`. Vitest sintetiza exports nombrados y enmascara esa diferencia,
  // así que el interop real en proceso Node ESM se cubre en parser.esm-interop.test.ts.
  async function buildXlsx(rows: (string | number)[][]): Promise<ArrayBuffer> {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('Movimientos')
    rows.forEach((row) => sheet.addRow(row))
    return (await workbook.xlsx.writeBuffer()) as unknown as ArrayBuffer
  }

  it('parsea un .xlsx real (formato ZIP) y extrae las transacciones', async () => {
    const buffer = await buildXlsx([
      ['Fecha', 'Descripción', 'Monto'],
      ['01/03/2024', 'COMPRA SUPERMERCADO', -45900],
      ['02/03/2024', 'ABONO SUELDO', 1200000],
    ])

    // Verifica que el fixture sea realmente un ZIP (cabecera PK), no un CSV.
    const magic = new Uint8Array(buffer.slice(0, 2))
    expect([magic[0], magic[1]]).toEqual([0x50, 0x4b])

    const transactions = await parseExcelFile(buffer)

    expect(transactions).toHaveLength(2)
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
  })

  it('respeta las columnas pre-etiquetadas de anomalías en .xlsx', async () => {
    const buffer = await buildXlsx([
      ['Fecha', 'Descripción', 'Monto', 'Tipo_Anomalia', 'Reclamable', 'Motivo_Reclamo'],
      ['05/04/2024', 'COMISION COBRADA', -8900, 'comision', 'SI', 'Cobro no informado'],
    ])

    const [transaction] = await parseExcelFile(buffer)

    expect(transaction.tipoAnomalia).toBe('COMISION')
    expect(transaction.reclamable).toBe(true)
    expect(transaction.motivoReclamo).toBe('Cobro no informado')
  })

  it('rechaza archivos .xls (OLE2) con un mensaje claro', async () => {
    const ole2 = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0x00, 0x00])
    await expect(parseExcelFile(ole2.buffer)).rejects.toThrow(/\.xls no soportado/)
  })
})

describe('parseExcelFile (cobertura adicional)', () => {
  function csvBuffer(text: string): ArrayBuffer {
    const bytes = new TextEncoder().encode(text)
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  }

  it('rechaza buffers que superan el tamaño máximo', async () => {
    const big = new Uint8Array(10 * 1024 * 1024 + 1)
    await expect(parseExcelFile(big.buffer)).rejects.toThrow(/Archivo demasiado grande/)
  })

  it('retorna [] para un workbook sin hojas', async () => {
    const emptyWorkbook = new ExcelJS.Workbook()
    const buffer = (await emptyWorkbook.xlsx.writeBuffer()) as unknown as ArrayBuffer
    const txs = await parseExcelFile(buffer)
    expect(txs).toEqual([])
  })

  it('parsea un CSV básico con cabeceras en español', async () => {
    const csv = 'Fecha,Descripción,Monto\n01/03/2024,COMPRA SUPERMERCADO,-45900\n02/03/2024,ABONO SUELDO,1200000\n'
    const txs = await parseExcelFile(csvBuffer(csv))
    expect(txs).toHaveLength(2)
    expect(txs[0]).toMatchObject({ date: '2024-03-01', description: 'COMPRA SUPERMERCADO', amount: -45900, type: 'debit' })
    expect(txs[1]).toMatchObject({ date: '2024-03-02', description: 'ABONO SUELDO', amount: 1200000, type: 'credit' })
  })

  it('elimina BOM y filas vacías', async () => {
    const csv = '\ufeffFecha,Descripción,Monto\n01/03/2024,COMPRA,-1000\n\n'
    const txs = await parseExcelFile(csvBuffer(csv))
    expect(txs).toHaveLength(1)
  })

  it('resuelve IDs de referencia originales a IDs generados', async () => {
    const csv = 'Fecha,Descripción,Monto,Id_Transaccion,Id_Transaccion_Referencia\n01/03/2024,COMPRA,-1000,tx-orig-1,\n02/03/2024,REVERSA,1000,tx-orig-2,tx-orig-1\n'
    const txs = await parseExcelFile(csvBuffer(csv))
    expect(txs).toHaveLength(2)
    expect(txs[1].idTransaccionReferencia).toBe(txs[0].id)
  })

  it('parsea columnas de anomalías pre-etiquetadas en CSV', async () => {
    const csv = 'Fecha,Descripción,Monto,Tipo_Anomalia,Reclamable,Motivo_Reclamo\n05/04/2024,COMISION COBRADA,-8900,comision,SI,Cobro no informado\n'
    const [tx] = await parseExcelFile(csvBuffer(csv))
    expect(tx.tipoAnomalia).toBe('COMISION')
    expect(tx.reclamable).toBe(true)
    expect(tx.motivoReclamo).toBe('Cobro no informado')
  })

  it('retorna [] si el CSV tiene menos de 2 líneas', async () => {
    expect(await parseExcelFile(csvBuffer('Fecha,Descripción,Monto'))).toEqual([])
  })

  it('descarta transacciones con monto 0', async () => {
    const csv = 'Fecha,Descripción,Monto\n01/03/2024,COMPRA,0\n02/03/2024,ABONO,5000\n'
    const txs = await parseExcelFile(csvBuffer(csv))
    expect(txs).toHaveLength(1)
    expect(txs[0].description).toBe('ABONO')
  })
})

describe('parsePDFFile (cobertura adicional)', () => {
  it('rechaza buffers no-PDF sin lanzar error no controlado', async () => {
    const bad = Buffer.from('not a pdf')
    await expect(parsePDFFile(bad)).rejects.toBeTruthy()
  })

  it('rechaza PDFs que superan el tamaño máximo', async () => {
    const big = Buffer.alloc(10 * 1024 * 1024 + 1)
    await expect(parsePDFFile(big)).rejects.toThrow(/Archivo demasiado grande/)
  })
})
