/**
 * Validación pura del archivo que el usuario intenta analizar.
 *
 * Límites reales verificados en `origin/main` (2026-12-25):
 * - Tamaño máximo: 10 MB = 10 * 1024 * 1024 bytes.
 *   - `analysis-svc/src/infrastructure/adapters/parser.ts:83` (`parseExcelFile`,
 *     `MAX_BUFFER_SIZE = 10 * 1024 * 1024`).
 *   - `analysis-svc/src/infrastructure/adapters/parser.ts:317` (`parsePDFFile`,
 *     `MAX_BUFFER_SIZE = 10 * 1024 * 1024`).
 *   - `frontend/next.config.js:113` (`serverActions.bodySizeLimit: '10mb'`).
 * - Formatos realmente procesables:
 *   - PDF: `analysis-svc/src/infrastructure/adapters/composite-parser.adapter.ts:7-8`.
 *   - CSV y Excel `.xlsx`: `composite-parser.adapter.ts:10-11` → `parseExcelFile`
 *     (detecta CSV vs ZIP `.xlsx`) + `parser.ts:102-106` (interop ESM de `exceljs`
 *     resuelto con `resolveExcelJSWorkbook`).
 *   - `.xls` (OLE2) NO está soportado: `parser.ts:98-99` lanza
 *     `Formato .xls no soportado. Guarda el archivo como .xlsx o CSV.`
 * - MIME del archivo original que espera Storage (`analysis-files`):
 *   `frontend/src/infrastructure/adapters/supabase-storage.ts:38-45` y
 *   `frontend/AGENTS.md:61`. El navegador puede reportar `''` u
 *   `application/octet-stream` para CSV/XLSX: se toleran si la extensión es válida.
 */

export type SupportedUploadFormat = 'pdf' | 'csv' | 'xlsx'

export type UploadValidationErrorCode =
  | 'empty_file'
  | 'file_too_large'
  | 'unsupported_extension'
  | 'mime_mismatch'

export interface UploadFileDescriptor {
  name: string
  size: number
  type: string
}

export interface UploadValidationSuccess {
  ok: true
  format: SupportedUploadFormat
  extension: '.pdf' | '.csv' | '.xlsx'
  /** MIME canónico que se guarda en `analyses.file_type` y se envía a Storage. */
  canonicalMimeType: string
}

export interface UploadValidationFailure {
  ok: false
  code: UploadValidationErrorCode
  /** Qué pasó, en español y con el dato concreto del archivo. */
  message: string
  /** Qué hacer a continuación. */
  guidance: string
}

export type UploadValidationResult = UploadValidationSuccess | UploadValidationFailure

const MEGABYTE = 1024 * 1024

export const MAX_UPLOAD_SIZE_BYTES = 10 * MEGABYTE
export const MAX_UPLOAD_SIZE_MB = MAX_UPLOAD_SIZE_BYTES / MEGABYTE

export const SUPPORTED_UPLOAD_FORMATS: readonly SupportedUploadFormat[] = ['pdf', 'csv', 'xlsx']

export const SUPPORTED_UPLOAD_EXTENSIONS: Record<SupportedUploadFormat, '.pdf' | '.csv' | '.xlsx'> = {
  pdf: '.pdf',
  csv: '.csv',
  xlsx: '.xlsx',
}

export const SUPPORTED_UPLOAD_MIME_TYPES: Record<SupportedUploadFormat, string> = {
  pdf: 'application/pdf',
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}

/** Valor exacto para el atributo `accept` del `<input type="file">`. */
export const ACCEPTED_FILE_TYPES_ATTRIBUTE = '.pdf,.csv,.xlsx'

/** Texto de ayuda visible junto al input de subida. */
export const UPLOAD_FORMATS_HELP =
  'Formatos aceptados: PDF, CSV o Excel (.xlsx) · Máximo 10 MB'

/** Formatos listados en los mensajes de error de formato. */
const FORMATS_LIST = 'PDF (.pdf), CSV (.csv) o Excel (.xlsx)'

/**
 * MIME compatibles con cada extensión. Incluye variantes que algunos sistemas
 * operativos/navegadores asocian a los mismos archivos (p. ej. CSV/XLSX en
 * Windows se reportan como `application/vnd.ms-excel`).
 */
const COMPATIBLE_MIME_TYPES: Record<SupportedUploadFormat, readonly string[]> = {
  pdf: ['application/pdf', 'application/x-pdf'],
  csv: ['text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel'],
  xlsx: [
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'application/zip',
    'application/x-zip-compressed',
  ],
}

/** MIME genéricos: el navegador no supo qué tipo tiene el archivo. No bloquean. */
const GENERIC_MIME_TYPES = new Set(['', 'application/octet-stream'])

/** MIME que sí son contradictorios con cualquier cartola soportada. */
const CONTRADICTORY_MIME_TYPES = new Set([
  'application/pdf',
  'text/csv',
  'application/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/zip',
  'application/x-zip-compressed',
  'text/html',
  'application/xhtml+xml',
  'application/json',
  'application/javascript',
  'text/javascript',
  'application/xml',
  'text/xml',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/x-msdownload',
  'application/x-executable',
  'application/x-sh',
  'application/x-httpd-php',
])

const CONTRADICTORY_MIME_PREFIXES = ['image/', 'audio/', 'video/', 'font/', 'model/']

function normalizeMimeType(type: string | null | undefined): string {
  return (type ?? '').split(';')[0].trim().toLowerCase().slice(0, 80)
}

function extractLastExtension(fileName: string): string {
  const name = (fileName ?? '').trim().toLowerCase()
  const lastDot = name.lastIndexOf('.')
  if (lastDot <= 0 || lastDot === name.length - 1) return ''
  return name.slice(lastDot)
}

function extractPreviousSupportedExtension(fileName: string, lastExtension: string): string | null {
  const name = (fileName ?? '').trim().toLowerCase()
  if (!lastExtension) return null
  const withoutLast = name.slice(0, name.length - lastExtension.length)
  const previousDot = withoutLast.lastIndexOf('.')
  if (previousDot <= 0 || previousDot === withoutLast.length - 1) return null
  const previous = withoutLast.slice(previousDot)
  return ['.pdf', '.csv', '.xlsx'].includes(previous) ? previous : null
}

function extensionToFormat(extension: string): SupportedUploadFormat | null {
  if (extension === '.pdf') return 'pdf'
  if (extension === '.csv') return 'csv'
  if (extension === '.xlsx') return 'xlsx'
  return null
}

/** Convierte bytes a MB con formato local chileno (coma decimal). */
export function formatMegabytes(bytes: number): string {
  const megabytes = bytes / MEGABYTE
  return `${megabytes.toLocaleString('es-CL', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  })} MB`
}

/**
 * Peso real del archivo para el mensaje de error. Si el redondeo a 1 decimal
 * empata con el tope (p. ej. 10 MB + 1 byte), agrega los bytes exactos para
 * que el usuario vea que sí superó el límite.
 */
export function formatFileSizeForMessage(bytes: number): string {
  const formatted = formatMegabytes(bytes)
  if (bytes > MAX_UPLOAD_SIZE_BYTES && formatted === `${MAX_UPLOAD_SIZE_MB} MB`) {
    return `${formatted} (${bytes.toLocaleString('es-CL')} bytes)`
  }
  return formatted
}

function isClearlyContradictoryMime(mime: string, format: SupportedUploadFormat): boolean {
  if (GENERIC_MIME_TYPES.has(mime)) return false
  if (COMPATIBLE_MIME_TYPES[format].includes(mime)) return false
  if (CONTRADICTORY_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix))) return true
  return CONTRADICTORY_MIME_TYPES.has(mime)
}

/**
 * MIME canónico para Storage/`analyses.file_type` derivado de la extensión.
 * Se prefiere la extensión porque el navegador puede entregar `file.type === ''`
 * (especialmente en CSV/XLSX) y el worker elige parser por `file_type`.
 */
export function canonicalMimeTypeForFile(file: { name?: string | null; type?: string | null }): string {
  const extension = extractLastExtension(file.name ?? '')
  const format = extensionToFormat(extension)
  if (format) return SUPPORTED_UPLOAD_MIME_TYPES[format]

  const declared = normalizeMimeType(file.type)
  const byMime = SUPPORTED_UPLOAD_FORMATS.find((candidate) =>
    COMPATIBLE_MIME_TYPES[candidate].includes(declared)
  )
  return byMime ? SUPPORTED_UPLOAD_MIME_TYPES[byMime] : SUPPORTED_UPLOAD_MIME_TYPES.pdf
}

/**
 * Valida formato, tamaño y coherencia extensión/MIME antes de tocar Storage,
 * `analyses` o `/v1/analyze`.
 */
export function validateUploadFile(file: UploadFileDescriptor): UploadValidationResult {
  if (!file || file.size === 0) {
    return {
      ok: false,
      code: 'empty_file',
      message: 'El archivo está vacío (0 bytes).',
      guidance: `Vuelve a exportar tu cartola desde el sitio de tu banco y súbela de nuevo. Aceptamos solo ${FORMATS_LIST}.`,
    }
  }

  const extension = extractLastExtension(file.name)

  if (!extension) {
    return {
      ok: false,
      code: 'unsupported_extension',
      message: 'El archivo no tiene extensión.',
      guidance: `Aceptamos solo cartolas en ${FORMATS_LIST} tal como las exporta tu banco. Vuelve a descargarla sin renombrarla.`,
    }
  }

  const format = extensionToFormat(extension)
  if (!format) {
    const previousSupported = extractPreviousSupportedExtension(file.name, extension)
    if (previousSupported) {
      return {
        ok: false,
        code: 'unsupported_extension',
        message: `El archivo tiene una extensión adicional (${extension}) después de ${previousSupported}.`,
        guidance: `Solo aceptamos archivos que terminen en .pdf, .csv o .xlsx. Vuelve a descargar la cartola desde tu banco sin renombrarla.`,
      }
    }

    if (extension === '.xls') {
      return {
        ok: false,
        code: 'unsupported_extension',
        message: 'El formato .xls no está soportado.',
        guidance: `Ábrelo en Excel y guárdalo como .xlsx o expórtalo como CSV. En esta versión aceptamos solo ${FORMATS_LIST}.`,
      }
    }

    return {
      ok: false,
      code: 'unsupported_extension',
      message: `El formato ${extension} no está soportado.`,
      guidance: `Aceptamos solo cartolas en ${FORMATS_LIST} tal como las exporta tu banco.`,
    }
  }

  if (file.size > MAX_UPLOAD_SIZE_BYTES) {
    return {
      ok: false,
      code: 'file_too_large',
      message: `Tu archivo pesa ${formatFileSizeForMessage(file.size)} y el máximo permitido es ${MAX_UPLOAD_SIZE_MB} MB.`,
      guidance:
        'Descarga solo el período que necesitas en PDF o CSV, o divide la cartola en archivos más pequeños e inténtalo de nuevo.',
    }
  }

  const mime = normalizeMimeType(file.type)
  if (isClearlyContradictoryMime(mime, format)) {
    return {
      ok: false,
      code: 'mime_mismatch',
      message: `El archivo tiene extensión ${extension} pero el navegador lo identifica como "${mime}".`,
      guidance: `Vuelve a descargar la cartola original desde tu banco. Aceptamos solo ${FORMATS_LIST}.`,
    }
  }

  return {
    ok: true,
    format,
    extension: SUPPORTED_UPLOAD_EXTENSIONS[format],
    canonicalMimeType: SUPPORTED_UPLOAD_MIME_TYPES[format],
  }
}
