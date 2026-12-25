import {
  ACCEPTED_FILE_TYPES_ATTRIBUTE,
  MAX_UPLOAD_SIZE_BYTES,
  MAX_UPLOAD_SIZE_MB,
  SUPPORTED_UPLOAD_FORMATS,
  UPLOAD_FORMATS_HELP,
  canonicalMimeTypeForFile,
  formatFileSizeForMessage,
  validateUploadFile,
} from './upload-file'

const MB = 1024 * 1024

describe('constantes de límites de subida', () => {
  it('expone el tope real de 10 MB y solo PDF/CSV/XLSX', () => {
    expect(MAX_UPLOAD_SIZE_BYTES).toBe(10 * MB)
    expect(MAX_UPLOAD_SIZE_MB).toBe(10)
    expect(SUPPORTED_UPLOAD_FORMATS).toEqual(['pdf', 'csv', 'xlsx'])
    expect(ACCEPTED_FILE_TYPES_ATTRIBUTE).toBe('.pdf,.csv,.xlsx')
    expect(ACCEPTED_FILE_TYPES_ATTRIBUTE).not.toContain('.xls,')
    expect(UPLOAD_FORMATS_HELP).toContain('PDF')
    expect(UPLOAD_FORMATS_HELP).toContain('CSV')
    expect(UPLOAD_FORMATS_HELP).toContain('.xlsx')
    expect(UPLOAD_FORMATS_HELP).toContain('10 MB')
  })
})

describe('validateUploadFile — tamaños límite', () => {
  it('acepta un archivo de 1 byte con formato válido', () => {
    const result = validateUploadFile({ name: 'cartola.pdf', size: 1, type: 'application/pdf' })
    expect(result).toEqual({
      ok: true,
      format: 'pdf',
      extension: '.pdf',
      canonicalMimeType: 'application/pdf',
    })
  })

  it('acepta exactamente el máximo (10 MB) y rechaza el máximo + 1 byte', () => {
    const exact = validateUploadFile({
      name: 'cartola.pdf',
      size: MAX_UPLOAD_SIZE_BYTES,
      type: 'application/pdf',
    })
    expect(exact.ok).toBe(true)

    const over = validateUploadFile({
      name: 'cartola.pdf',
      size: MAX_UPLOAD_SIZE_BYTES + 1,
      type: 'application/pdf',
    })
    expect(over.ok).toBe(false)
    if (!over.ok) {
      expect(over.code).toBe('file_too_large')
      expect(over.message).toContain('máximo permitido es 10 MB')
      expect(over.message).toContain('10.485.761 bytes')
      expect(over.guidance).toMatch(/PDF|CSV/)
    }
  })

  it('muestra el peso real en MB con formato chileno cuando excede el tope', () => {
    const size = Math.round(18.4 * MB)
    const result = validateUploadFile({ name: 'cartola.xlsx', size, type: '' })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('file_too_large')
      expect(result.message).toContain('18,4 MB')
      expect(result.message).toContain('máximo permitido es 10 MB')
    }
  })

  it('rechaza archivo vacío (0 bytes) con guía para re-exportarlo', () => {
    const result = validateUploadFile({ name: 'cartola.pdf', size: 0, type: 'application/pdf' })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('empty_file')
      expect(result.message).toContain('vacío')
      expect(result.message).toContain('0 bytes')
      expect(result.guidance).toMatch(/exportar/i)
      expect(result.guidance).toContain('PDF (.pdf)')
    }
  })

  it('formatea correctamente el límite exacto de 10 MB', () => {
    expect(formatFileSizeForMessage(18.4 * MB)).toBe('18,4 MB')
    expect(formatFileSizeForMessage(MAX_UPLOAD_SIZE_BYTES)).toBe('10 MB')
  })
})

describe('validateUploadFile — extensiones y MIME', () => {
  it.each([
    ['cartola.PDF', 'pdf', 'application/pdf'],
    ['cartola.xLsX', 'xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['cartola.CSV', 'csv', 'text/csv'],
  ])('acepta extensiones mayúsculas/mixtas: %s', (name, format, mime) => {
    const result = validateUploadFile({ name, size: 100, type: '' })
    expect(result).toEqual({
      ok: true,
      format,
      extension: `.${format}`,
      canonicalMimeType: mime,
    })
  })

  it('permite MIME vacío o application/octet-stream si la extensión es válida', () => {
    for (const type of ['', 'application/octet-stream']) {
      for (const name of ['cartola.csv', 'cartola.xlsx', 'cartola.pdf']) {
        expect(validateUploadFile({ name, size: 100, type }).ok).toBe(true)
      }
    }
  })

  it('permite MIME de Excel/CSV habituales en Windows sin falsos positivos', () => {
    expect(validateUploadFile({ name: 'cartola.csv', size: 100, type: 'application/vnd.ms-excel' }).ok).toBe(true)
    expect(validateUploadFile({ name: 'cartola.xlsx', size: 100, type: 'application/zip' }).ok).toBe(true)
    expect(
      validateUploadFile({ name: 'cartola.xlsx', size: 100, type: 'application/vnd.ms-excel' }).ok
    ).toBe(true)
  })

  it('rechaza un MIME claramente contradictorio con mensaje accionable', () => {
    const result = validateUploadFile({ name: 'cartola.pdf', size: 100, type: 'image/png' })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('mime_mismatch')
      expect(result.message).toContain('.pdf')
      expect(result.message).toContain('image/png')
      expect(result.guidance).toContain('PDF (.pdf), CSV (.csv) o Excel (.xlsx)')
    }
  })

  it('rechaza MIME de otro formato soportado (text/csv en .xlsx)', () => {
    const result = validateUploadFile({ name: 'cartola.xlsx', size: 100, type: 'text/csv' })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('mime_mismatch')
  })

  it('rechaza doble extensión engañosa (.pdf.exe)', () => {
    const result = validateUploadFile({ name: 'archivo.pdf.exe', size: 100, type: 'application/octet-stream' })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('unsupported_extension')
      expect(result.message).toContain('.exe')
      expect(result.message).toContain('.pdf')
      expect(result.guidance).toContain('.pdf, .csv o .xlsx')
    }
  })

  it('rechaza .xls (parser analysis-svc no lo soporta) y sugiere .xlsx o CSV', () => {
    const result = validateUploadFile({ name: 'cartola.xls', size: 100, type: 'application/vnd.ms-excel' })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('unsupported_extension')
      expect(result.message).toContain('.xls')
      expect(result.message).toMatch(/no está soportado/i)
      expect(result.guidance).toContain('.xlsx')
      expect(result.guidance).toContain('CSV')
    }
  })

  it('rechaza archivo sin extensión', () => {
    const result = validateUploadFile({ name: 'cartola', size: 100, type: 'application/pdf' })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('unsupported_extension')
      expect(result.message).toMatch(/no tiene extensión/i)
      expect(result.guidance).toContain('PDF (.pdf)')
    }
  })

  it('rechaza extensión no soportada listando los formatos aceptados', () => {
    const result = validateUploadFile({ name: 'notas.txt', size: 100, type: 'text/plain' })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('unsupported_extension')
      expect(result.message).toContain('.txt')
      expect(result.guidance).toContain('PDF (.pdf), CSV (.csv) o Excel (.xlsx)')
    }
  })

  it('ningún fallo devuelve mensajes vacíos ni stack traces', () => {
    const cases = [
      { name: 'a.pdf', size: 0, type: 'application/pdf' },
      { name: 'a.pdf', size: MAX_UPLOAD_SIZE_BYTES + 1, type: 'application/pdf' },
      { name: 'a.txt', size: 10, type: 'text/plain' },
      { name: 'a.pdf', size: 10, type: 'image/png' },
      { name: 'a.pdf.exe', size: 10, type: '' },
      { name: 'a.xls', size: 10, type: 'application/vnd.ms-excel' },
    ]
    for (const descriptor of cases) {
      const result = validateUploadFile(descriptor)
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.message.trim().length).toBeGreaterThan(10)
        expect(result.guidance.trim().length).toBeGreaterThan(10)
        expect(`${result.message} ${result.guidance}`).not.toMatch(/\bat\s+\S+:\d+:\d+/)
        expect(`${result.message} ${result.guidance}`).not.toMatch(/<html|SQL|stack/i)
      }
    }
  })
})

describe('canonicalMimeTypeForFile', () => {
  it('prioriza la extensión cuando el navegador no informa MIME', () => {
    expect(canonicalMimeTypeForFile({ name: 'cartola.csv', type: '' })).toBe('text/csv')
    expect(canonicalMimeTypeForFile({ name: 'cartola.XLSX', type: 'application/octet-stream' })).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
    expect(canonicalMimeTypeForFile({ name: 'cartola.PDF', type: '' })).toBe('application/pdf')
  })
})
