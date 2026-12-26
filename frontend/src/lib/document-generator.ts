import type { Analysis, DetectedAnomaly } from '@/domain'
import { formatCLP } from '@/lib/utils'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let docxModule: any = null
const getDocx = async () => {
  if (!docxModule) {
    docxModule = await import('docx')
  }
  return docxModule
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let pdfLibModule: any = null
const getPdfLib = async () => {
  if (!pdfLibModule) {
    pdfLibModule = await import('pdf-lib')
  }
  return pdfLibModule
}

/**
 * pdf-lib con StandardFonts.Helvetica usa codificación WinAnsi (CP1252).
 * Cualquier carácter fuera de ese set (flechas "→", emojis, "≤", etc.) hace
 * que `font.encodeText` lance `WinAnsi cannot encode` y tumba toda la descarga.
 *
 * Esta función conserva letras españolas, ñ, ¿, ¡, símbolos moneda europeos y
 * signos tipográficos WinAnsi, traduce operadores comunes a ASCII y elimina de
 * forma limpia el resto (sin dejar dobles espacios).
 */
const CP1252_EXTRA = new Set(Array.from('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'))

const WIN_ANSI_REPLACEMENTS: Record<string, string> = {
  '→': '->',
  '←': '<-',
  '↔': '<->',
  '⇒': '=>',
  '≤': '<=',
  '≥': '>=',
  '≠': '!=',
  '✓': '',
  '✔': '',
  '✗': '',
  '✘': '',
}

function isWinAnsiChar(char: string): boolean {
  const code = char.codePointAt(0) ?? 0
  if (code >= 0x20 && code <= 0x7e) return true
  if (code >= 0xa0 && code <= 0xff) return true
  return CP1252_EXTRA.has(char)
}

export function toWinAnsiText(input: string): string {
  const source = String(input ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  let out = ''
  for (const char of source) {
    if (isWinAnsiChar(char)) {
      out += char
    } else if (Object.prototype.hasOwnProperty.call(WIN_ANSI_REPLACEMENTS, char)) {
      out += WIN_ANSI_REPLACEMENTS[char]
    } else {
      // Carácter no representable en WinAnsi (emoji, símbolo raro): se omite.
    }
  }
  return out.replace(/ {2,}/g, ' ').trim()
}

function evidenceLine(anomaly: DetectedAnomaly): string {
  const evidence = anomaly.evidence
  if (evidence) {
    return [
      evidence.period ? `Período ${evidence.period}` : '',
      evidence.count ? `${evidence.count} cobros` : '',
      evidence.dates?.length ? `Fechas ${evidence.dates.slice(0, 4).join(', ')}` : '',
    ]
      .filter(Boolean)
      .join(' · ')
  }
  return anomaly.detail ?? ''
}

interface LetterData {
  analysis: Analysis
  anomalies: DetectedAnomaly[]
  bankName?: string
  businessName?: string
  userName?: string
  rut?: string
  date: string
}

/**
 * Construye la carta formal DOCX. `docx` escapa XML internamente: pasar texto
 * plano evita doble escape (`&amp;amp;`) en el documento descargado.
 */
async function generateComplaintLetter(data: LetterData): Promise<unknown> {
  const docx = await getDocx()
  const { Document, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, HeadingLevel } = docx
  const { analysis, anomalies, bankName, businessName, userName, rut, date } = data

  const totalRecoverable = anomalies.reduce((sum, a) => sum + a.recoverableAmount, 0)

  return new Document({
    sections: [
      {
        properties: {},
        children: [
          new Paragraph({
            text: 'CARTA DE RECLAMO FORMAL',
            heading: HeadingLevel.HEADING_1,
            alignment: AlignmentType.CENTER,
            spacing: { after: 400 },
          }),

          new Paragraph({
            children: [
              new TextRun({
                text: `Fecha: ${date}`,
                bold: true,
              }),
            ],
            spacing: { after: 200 },
          }),

          new Paragraph({
            text: 'DATOS DEL RECLAMANTE',
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 200, after: 200 },
          }),
          new Paragraph({
            children: [
              new TextRun({ text: 'Nombre: ', bold: true }),
              new TextRun(userName || 'No especificado'),
            ],
          }),
          new Paragraph({
            children: [
              new TextRun({ text: 'RUT: ', bold: true }),
              new TextRun(rut || 'No especificado'),
            ],
          }),
          new Paragraph({
            children: [
              new TextRun({ text: 'Empresa: ', bold: true }),
              new TextRun(businessName || 'No especificado'),
            ],
            spacing: { after: 200 },
          }),

          new Paragraph({
            text: 'DATOS DEL BANCO',
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 200, after: 200 },
          }),
          new Paragraph({
            children: [
              new TextRun({ text: 'Banco: ', bold: true }),
              new TextRun(bankName || analysis.bank || 'No especificado'),
            ],
          }),
          new Paragraph({
            children: [
              new TextRun({ text: 'Período analizado: ', bold: true }),
              new TextRun(`${analysis.period_start || 'N/A'} al ${analysis.period_end || 'N/A'}`),
            ],
            spacing: { after: 200 },
          }),

          new Paragraph({
            text: 'MOTIVO DEL RECLAMO',
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 200, after: 200 },
          }),
          new Paragraph({
            text: 'Por medio de la presente, me dirijo a Uds. para formular reclamo formal por cobros indebidos detectados en el estado de cuenta correspondiente al período antes mencionado.',
            spacing: { after: 200 },
          }),
          new Paragraph({
            text: 'ANOMALÍAS DETECTADAS',
            heading: HeadingLevel.HEADING_3,
            spacing: { before: 200, after: 200 },
          }),

          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  new TableCell({
                    children: [new Paragraph({ children: [new TextRun({ text: 'Tipo', bold: true })] })],
                    width: { size: 20, type: WidthType.PERCENTAGE },
                  }),
                  new TableCell({
                    children: [new Paragraph({ children: [new TextRun({ text: 'Descripción', bold: true })] })],
                    width: { size: 50, type: WidthType.PERCENTAGE },
                  }),
                  new TableCell({
                    children: [new Paragraph({ children: [new TextRun({ text: 'Monto', bold: true })] })],
                    width: { size: 30, type: WidthType.PERCENTAGE },
                  }),
                ],
              }),
              ...anomalies.map((anomaly: DetectedAnomaly) =>
                new TableRow({
                  children: [
                    new TableCell({
                      children: [new Paragraph({ children: [new TextRun({ text: anomaly.type.replace('_', ' ').toUpperCase(), bold: true })] })],
                    }),
                    new TableCell({
                      children: [
                        new Paragraph({ children: [new TextRun({ text: anomaly.title || '', bold: true })] }),
                        new Paragraph({ children: [new TextRun({ text: anomaly.description || '', size: 20 })] }),
                        new Paragraph({ children: [new TextRun({ text: evidenceLine(anomaly), size: 20, italics: true })] }),
                      ],
                    }),
                    new TableCell({
                      children: [new Paragraph({ children: [new TextRun({ text: formatCLP(anomaly.recoverableAmount) })] })],
                    }),
                  ],
                })
              ),
              new TableRow({
                children: [
                  new TableCell({
                    children: [new Paragraph({ children: [new TextRun({ text: 'TOTAL', bold: true })] })],
                    columnSpan: 2,
                  }),
                  new TableCell({
                    children: [new Paragraph({ children: [new TextRun({ text: formatCLP(totalRecoverable), bold: true })] })],
                  }),
                ],
              }),
            ],
          }),

          new Paragraph({ text: '', spacing: { before: 200 } }),

          new Paragraph({
            text: 'SOLICITUD',
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 200, after: 200 },
          }),
          new Paragraph({
            text: `En virtud de lo expuesto, solicito formalmente la devolución de la suma de ${formatCLP(totalRecoverable)}, correspondiente a cargos indebidos, comisiones duplicadas y/o errores en el cobro de cuotas detectados en el análisis de mi estado de cuenta.`,
            spacing: { after: 200 },
          }),
          new Paragraph({
            text: 'Asimismo, solicito que se adopten las medidas necesarias para evitar que estas situaciones se repitan en el futuro.',
            spacing: { after: 400 },
          }),

          new Paragraph({
            text: 'Sin otro particular, saluda atentamente,',
            spacing: { before: 400, after: 200 },
          }),
          new Paragraph({
            children: [
              new TextRun({ text: userName || 'Firma', bold: true }),
            ],
          }),
          new Paragraph({
            children: [
              new TextRun({ text: `RUT: ${rut || 'No especificado'}` }),
            ],
          }),
          new Paragraph({
            children: [
              new TextRun({ text: `Empresa: ${businessName || 'No especificado'}` }),
            ],
          }),

          new Paragraph({
            text: 'Este documento fue generado automáticamente por CobroDetector.cl',
            spacing: { before: 400 },
            alignment: AlignmentType.CENTER,
          }),
        ],
      },
    ],
  })
}

export async function generateWordDocument(data: LetterData): Promise<Uint8Array> {
  const docx = await getDocx()
  const { Packer } = docx
  const doc = await generateComplaintLetter(data)
  const buffer = await Packer.toBuffer(doc)
  return new Uint8Array(buffer)
}

interface PdfFontLike {
  widthOfTextAtSize: (text: string, size: number) => number
}

/** Envuelve texto respetando el ancho real medido con la fuente (sin cortar palabras salvo tokens muy largos). */
export function wrapPlainText(
  text: string,
  font: PdfFontLike,
  size: number,
  maxWidth: number
): string[] {
  const clean = text.trim()
  if (!clean) return []
  const words = clean.split(' ')
  const lines: string[] = []
  let current = ''

  const pushWord = (word: string) => {
    if (!current) {
      if (font.widthOfTextAtSize(word, size) <= maxWidth) {
        current = word
        return
      }
      // Token más ancho que la columna: partir por caracteres.
      let chunk = ''
      for (const ch of word) {
        if (font.widthOfTextAtSize(chunk + ch, size) > maxWidth && chunk) {
          lines.push(chunk)
          chunk = ch
        } else {
          chunk += ch
        }
      }
      current = chunk
      return
    }
    const candidate = `${current} ${word}`
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate
    } else {
      lines.push(current)
      current = ''
      pushWord(word)
    }
  }

  for (const word of words) pushWord(word)
  if (current) lines.push(current)
  return lines
}

export async function generatePDFDocument(data: LetterData): Promise<Uint8Array> {
  const pdfLib = await getPdfLib()
  const { PDFDocument, rgb, StandardFonts } = pdfLib

  const pdfDoc = await PDFDocument.create()
  const PAGE_SIZE: [number, number] = [595.28, 841.89]
  let currentPage = pdfDoc.addPage(PAGE_SIZE)
  const { height } = currentPage.getSize()
  const LEFT = 50
  const MAX_WIDTH = 495.28
  const TOP_Y = height - 50
  const BOTTOM_LIMIT = 64

  const font = await pdfDoc.embedFont(StandardFonts.Helvetica)
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold)

  const totalRecoverable = data.anomalies.reduce((sum, a) => sum + a.recoverableAmount, 0)

  let yPosition = TOP_Y

  function ensureSpace(neededHeight: number): void {
    if (yPosition - neededHeight < BOTTOM_LIMIT) {
      currentPage = pdfDoc.addPage(PAGE_SIZE)
      yPosition = TOP_Y
    }
  }

  interface DrawTextOptions {
    fontRef?: unknown
    size?: number
    color?: unknown
    indent?: number
    gapAfter?: number
  }

  function drawWrapped(rawText: string, options: DrawTextOptions = {}): void {
    const clean = toWinAnsiText(rawText)
    const size = options.size ?? 11
    const activeFont = options.fontRef ?? font
    const lineHeight = Math.round(size * 1.45 * 10) / 10
    const indent = options.indent ?? 0
    const lines = clean
      ? wrapPlainText(clean, activeFont as PdfFontLike, size, MAX_WIDTH - indent)
      : []

    for (const line of lines) {
      ensureSpace(lineHeight)
      currentPage.drawText(line, {
        x: LEFT + indent,
        y: yPosition,
        size,
        font: activeFont,
        ...(options.color !== undefined ? { color: options.color } : {}),
        lineHeight,
      })
      yPosition -= lineHeight
    }
    yPosition -= options.gapAfter ?? 6
  }

  function drawHeading(title: string): void {
    ensureSpace(36)
    drawWrapped(title, { fontRef: boldFont, size: 13, gapAfter: 10 })
  }

  const ink = rgb(0.08, 0.09, 0.12)
  const muted = rgb(0.22, 0.22, 0.24)
  const accent = rgb(0.12, 0.25, 0.65)

  drawWrapped('CARTA DE RECLAMO FORMAL', { fontRef: boldFont, size: 18, color: ink, gapAfter: 10 })
  drawWrapped(`Fecha: ${data.date}`, { fontRef: boldFont, size: 11, gapAfter: 18 })

  drawHeading('DATOS DEL RECLAMANTE')
  drawWrapped(`Nombre: ${data.userName || 'No especificado'}`, { size: 11, gapAfter: 3 })
  drawWrapped(`RUT: ${data.rut || 'No especificado'}`, { size: 11, gapAfter: 3 })
  drawWrapped(`Empresa: ${data.businessName || 'No especificado'}`, { size: 11, gapAfter: 14 })

  drawHeading('DATOS DEL BANCO')
  drawWrapped(`Banco: ${data.bankName ?? data.analysis.bank ?? ''}`, { size: 11, gapAfter: 3 })
  drawWrapped(`Período: ${data.analysis.period_start || 'N/A'} al ${data.analysis.period_end || 'N/A'}`, { size: 11, gapAfter: 14 })

  drawHeading('MOTIVO DEL RECLAMO')
  drawWrapped(
    'Por medio de la presente, me dirijo a Uds. para formular reclamo formal por cobros indebidos detectados en el estado de cuenta correspondiente al período antes mencionado.',
    { size: 11, gapAfter: 16 }
  )

  drawHeading('ANOMALÍAS DETECTADAS')

  for (let index = 0; index < data.anomalies.length; index++) {
    const anomaly = data.anomalies[index]
    // Evita títulos huérfanos al final de página.
    ensureSpace(96)
    drawWrapped(`${index + 1}. ${anomaly.type.replace(/_/g, ' ').toUpperCase()}: ${anomaly.title}`, {
      fontRef: boldFont,
      size: 10.5,
      color: ink,
      gapAfter: 4,
    })
    drawWrapped(anomaly.description || '', { size: 9.5, color: ink, indent: 10, gapAfter: 4 })
    drawWrapped(`Evidencia: ${evidenceLine(anomaly) || 'Ver detalle en el reporte'}`, {
      size: 9,
      color: muted,
      indent: 10,
      gapAfter: 4,
    })
    drawWrapped(`Monto a reclamar: ${formatCLP(anomaly.recoverableAmount)}`, {
      fontRef: boldFont,
      size: 10,
      color: ink,
      indent: 10,
      gapAfter: 14,
    })
  }

  ensureSpace(70)
  drawWrapped(`TOTAL A RECUPERAR: ${formatCLP(totalRecoverable)}`, {
    fontRef: boldFont,
    size: 13,
    color: accent,
    gapAfter: 18,
  })

  drawHeading('SOLICITUD')
  drawWrapped(
    `En virtud de lo expuesto, solicito formalmente la devolución de la suma de ${formatCLP(totalRecoverable)}, correspondiente a cargos indebidos, comisiones duplicadas y/o errores en el cobro de cuotas detectados en el análisis de mi estado de cuenta.`,
    { size: 11, gapAfter: 14 }
  )
  drawWrapped('Asimismo, solicito que se adopten las medidas necesarias para evitar que estas situaciones se repitan en el futuro.', {
    size: 11,
    gapAfter: 20,
  })

  ensureSpace(90)
  drawWrapped('Sin otro particular, saluda atentamente,', { size: 11, gapAfter: 10 })
  drawWrapped(data.userName || 'Firma', { fontRef: boldFont, size: 11, gapAfter: 3 })
  drawWrapped(`RUT: ${data.rut || 'No especificado'}`, { size: 11, gapAfter: 3 })
  drawWrapped(`Empresa: ${data.businessName || 'No especificado'}`, { size: 11, gapAfter: 12 })

  ensureSpace(24)
  drawWrapped('Este documento fue generado automáticamente por CobroDetector.cl', {
    size: 8,
    color: muted,
    gapAfter: 0,
  })

  const pdfBytes = await pdfDoc.save()
  return new Uint8Array(pdfBytes)
}
