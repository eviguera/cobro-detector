import { generatePDFDocument, generateWordDocument, toWinAnsiText, wrapPlainText } from './document-generator'
import { PDFDocument } from 'pdf-lib'
import type { Analysis, DetectedAnomaly } from '@/domain'

const analysis = {
  id: '123e4567-e89b-12d3-a456-426614174000',
  bank: 'Banco & Compañía <Chile>',
  period_start: null,
  period_end: null,
} as unknown as Analysis

const baseLetter = {
  analysis,
  date: '25-12-2026',
  bankName: 'Banco & Cía ≤Límite→',
  userName: 'María Pérez & Juan',
}

describe('toWinAnsiText — defensa contra WinAnsi cannot encode', () => {
  it('conserva español/ñ/acentos/signos WinAnsi y traduce o elimina caracteres no representables', () => {
    expect(toWinAnsiText('Comisión Nº 1 ¿repetida? – $15.000 · €10 — “cita”')).toBe(
      'Comisión Nº 1 ¿repetida? – $15.000 · €10 — “cita”'
    )
    expect(toWinAnsiText('Cargo → revisar ≤ 10 días')).toBe('Cargo -> revisar <= 10 días')
    expect(toWinAnsiText('Comisión ✅  válida   ok')).toBe('Comisión válida ok')
  })

  it('normaliza saltos de línea y tabs a espacios simples', () => {
    expect(toWinAnsiText('Línea 1\n\tLínea 2\r\nLínea 3')).toBe('Línea 1 Línea 2 Línea 3')
  })
})

describe('wrapPlainText', () => {
  const fakeFont = { widthOfTextAtSize: (text: string, size: number) => text.length * size * 0.5 }

  it('envuelve por palabras sin superar el ancho máximo', () => {
    const lines = wrapPlainText('uno dos tres cuatro cinco seis', fakeFont, 10, 50)
    for (const line of lines) {
      expect(fakeFont.widthOfTextAtSize(line, 10)).toBeLessThanOrEqual(50)
    }
    expect(lines.join(' ')).toBe('uno dos tres cuatro cinco seis')
  })

  it('parte tokens individuales más largos que el ancho', () => {
    const lines = wrapPlainText('supercalifragilisticoespialidoso', fakeFont, 10, 50)
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.join('')).toBe('supercalifragilisticoespialidoso')
  })
})

describe('generatePDFDocument — generación real con pdf-lib', () => {
  it('no falla con flechas/emojis/≤ ni con &, <, > y genera un PDF válido multipágina si hay muchos hallazgos', async () => {
    const anomalies: DetectedAnomaly[] = Array.from({ length: 12 }, (_, i) => ({
      type: 'duplicate_commission',
      severity: 'high',
      title: `Comisión Nº ${i + 1} & "cargo" → revisar ✅ ≤ 10`,
      description:
        'Descripción larga con caracteres especiales & < > "comillas" y flechas → que antes rompían la codificación WinAnsi del PDF y además debería envolverse correctamente en varias líneas sin solaparse con el texto siguiente. '.repeat(
          2
        ),
      recoverableAmount: 15000,
      transactionRefs: ['tx-1'],
      detail: 'Detalle con emoji ⚠️ y símbolo ≥ 2',
    }))

    const bytes = await generatePDFDocument({ ...baseLetter, anomalies })
    expect(bytes).toBeInstanceOf(Uint8Array)
    expect(Array.from(bytes.slice(0, 5))).toEqual([0x25, 0x50, 0x44, 0x46, 0x2d]) // %PDF-

    const loaded = await PDFDocument.load(bytes)
    expect(loaded.getPageCount()).toBeGreaterThanOrEqual(2)
  })

  it('genera PDF válido también con cero hallazgos (respaldo de revisión)', async () => {
    const bytes = await generatePDFDocument({ ...baseLetter, anomalies: [] })
    const loaded = await PDFDocument.load(bytes)
    expect(loaded.getPageCount()).toBeGreaterThanOrEqual(1)
  })
})

describe('generateWordDocument — generación real con docx', () => {
  it('genera un .docx válido (ZIP PK) con texto que contiene & y < sin doble escape', async () => {
    const bytes = await generateWordDocument({
      ...baseLetter,
      anomalies: [
        {
          type: 'incorrect_charge',
          severity: 'medium',
          title: 'Cobro A & B <especial>',
          description: 'Detalle "citado" con & y <tags>',
          recoverableAmount: 8000,
          transactionRefs: ['tx-1'],
        },
      ],
    })
    expect(bytes).toBeInstanceOf(Uint8Array)
    expect(bytes[0]).toBe(0x50) // P
    expect(bytes[1]).toBe(0x4b) // K
    expect(bytes.length).toBeGreaterThan(1000)
  })
})
