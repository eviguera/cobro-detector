import { ApiError } from '@/infrastructure/http/client'

/**
 * Mapeo de errores del flujo de análisis a mensajes en español accionables.
 *
 * Regla: el texto que viene del servidor (body de error, stack, HTML, SQL,
 * paths internos) NUNCA se muestra al usuario. Solo se usa el status HTTP o un
 * código propio controlado; el resto se traduce a un mensaje seguro.
 */

export type AnalysisErrorCode =
  | 'no_credits'
  | 'file_too_large'
  | 'unsupported_file'
  | 'unreadable_file'
  | 'analysis_in_progress'
  | 'rate_limited'
  | 'unauthorized'
  | 'not_found'
  | 'service_unavailable'
  | 'server_error'
  | 'network'
  | 'timeout'
  | 'cancelled'
  | 'upload_failed'
  | 'unknown'

export interface FacingAnalysisError {
  code: AnalysisErrorCode
  title: string
  message: string
}

/** Mensaje propio del polling cuando se agota el tiempo de espera. */
export const ANALYSIS_TIMEOUT_MESSAGE =
  'El análisis está tardando más de lo esperado. Puedes revisar el historial en unos minutos y volver a intentarlo.'

/** Mensaje seguro para un abort/timeout controlado. */
export const ANALYSIS_ABORT_MESSAGE = 'El análisis tardó demasiado. Intenta nuevamente.'

const ANALYSIS_ERROR_COPY: Record<AnalysisErrorCode, { title: string; message: string }> = {
  no_credits: {
    title: 'Sin créditos disponibles',
    message: 'Sin créditos disponibles. Compra un plan para continuar.',
  },
  file_too_large: {
    title: 'Tu archivo es demasiado grande',
    message:
      'Tu archivo supera el tamaño máximo permitido (10 MB). Descarga solo el período que necesitas en PDF o CSV, o divide la cartola en archivos más pequeños e inténtalo de nuevo.',
  },
  unsupported_file: {
    title: 'Formato de archivo no soportado',
    message:
      'No pudimos procesar este formato. Sube tu cartola en PDF (.pdf), CSV (.csv) o Excel (.xlsx) tal como la descarga tu banco.',
  },
  unreadable_file: {
    title: 'No pudimos leer tu cartola',
    message:
      'No pudimos leer movimientos en tu archivo. Verifica que sea la cartola original del banco en PDF (.pdf), CSV (.csv) o Excel (.xlsx) y vuelve a descargarla.',
  },
  analysis_in_progress: {
    title: 'El análisis ya está en curso',
    message: 'Ya hay un análisis en curso para este archivo. Espera unos minutos o revisa tu historial.',
  },
  rate_limited: {
    title: 'Demasiados intentos',
    message: 'Hiciste varios intentos seguidos. Espera un minuto y vuelve a intentarlo.',
  },
  unauthorized: {
    title: 'Tu sesión expiró',
    message: 'Tu sesión expiró o no tienes permiso para este análisis. Vuelve a iniciar sesión e inténtalo de nuevo.',
  },
  not_found: {
    title: 'No encontramos tu análisis',
    message: 'No encontramos el análisis asociado a este archivo. Vuelve a subir tu cartola para intentarlo de nuevo.',
  },
  service_unavailable: {
    title: 'El servicio no está disponible',
    message:
      'El servicio de análisis no está disponible en este momento. Tus créditos no fueron consumidos; intenta nuevamente en unos minutos.',
  },
  server_error: {
    title: 'El servicio tuvo un problema',
    message:
      'Tuvimos un problema al analizar tu archivo. No se descontaron créditos por este intento. Vuelve a intentarlo en unos minutos.',
  },
  network: {
    title: 'No pudimos conectar con el servicio',
    message:
      'Revisa tu conexión a internet e inténtalo de nuevo. No se descontaron créditos por este intento.',
  },
  timeout: {
    title: 'El análisis tardó demasiado',
    message: ANALYSIS_TIMEOUT_MESSAGE,
  },
  cancelled: {
    title: 'Análisis cancelado',
    message: ANALYSIS_ABORT_MESSAGE,
  },
  upload_failed: {
    title: 'No pudimos subir tu cartola',
    message:
      'No pudimos subir tu cartola de forma segura. Revisa tu conexión a internet e inténtalo de nuevo.',
  },
  unknown: {
    title: 'No pudimos completar el análisis',
    message:
      'No pudimos completar el análisis. Vuelve a intentarlo en unos minutos; si el problema sigue, revisa que sea la cartola original de tu banco.',
  },
}

/** Error propio de la capa HTTP de análisis: ya trae un mensaje seguro. */
export class AnalysisApiError extends Error {
  readonly status?: number
  readonly code: AnalysisErrorCode

  constructor(code: AnalysisErrorCode, message: string, status?: number) {
    super(message)
    this.name = 'AnalysisApiError'
    this.code = code
    this.status = status
  }
}

/** Error propio de subida/registro previo al encolado: ya trae un mensaje seguro. */
export class AnalysisUploadError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'AnalysisUploadError'
    this.code = code
  }
}

export function copyForAnalysisError(code: AnalysisErrorCode): FacingAnalysisError {
  const copy = ANALYSIS_ERROR_COPY[code] ?? ANALYSIS_ERROR_COPY.unknown
  return { code, title: copy.title, message: copy.message }
}

/** Mapea un status HTTP (sin mirar el body crudo) a un mensaje seguro. */
export function mapStatusToAnalysisError(status: number | undefined): FacingAnalysisError {
  switch (status) {
    case 400:
      return copyForAnalysisError('unreadable_file')
    case 401:
    case 403:
      return copyForAnalysisError('unauthorized')
    case 402:
      return copyForAnalysisError('no_credits')
    case 404:
      return copyForAnalysisError('not_found')
    case 409:
      return copyForAnalysisError('analysis_in_progress')
    case 413:
      return copyForAnalysisError('file_too_large')
    case 415:
      return copyForAnalysisError('unsupported_file')
    case 422:
      return copyForAnalysisError('unreadable_file')
    case 429:
      return copyForAnalysisError('rate_limited')
    case 503:
      return copyForAnalysisError('service_unavailable')
    default:
      if (typeof status === 'number' && status >= 500) {
        return copyForAnalysisError('server_error')
      }
      return copyForAnalysisError('unknown')
  }
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

function isNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (error instanceof TypeError) return true
  return /failed to fetch|networkerror|network request failed|fetch failed|load failed|err_internet_disconnected/i.test(
    error.message
  )
}

export function isNoCreditsError(error: unknown): boolean {
  if (error instanceof ApiError && error.status === 402) return true
  if (error instanceof AnalysisApiError && error.code === 'no_credits') return true
  return false
}

/**
 * Traduce cualquier error del flujo a un mensaje seguro. Solo acepta textos
 * propios conocidos; jamás devuelve `error.message` de un servidor.
 */
export function toFacingAnalysisError(error: unknown): FacingAnalysisError {
  if (error instanceof AnalysisApiError) {
    return copyForAnalysisError(error.code)
  }

  if (error instanceof AnalysisUploadError) {
    if (isKnownAnalysisErrorCode(error.code)) {
      return copyForAnalysisError(error.code)
    }
    // Los errores de validación de archivo (empty_file, unsupported_extension,
    // mime_mismatch, file_too_large) traen un mensaje construido localmente por
    // `validateUploadFile`, nunca texto del servidor. Se mapean a un código
    // conocido de AnalysisErrorCode para mantener el tipo estable y poder
    // envolverlos en AnalysisApiError sin perder el mensaje accionable.
    const mappedCode: AnalysisErrorCode =
      error.code === 'empty_file' ? 'unreadable_file'
        : error.code === 'file_too_large' ? 'file_too_large'
          : 'unsupported_file'
    return {
      code: mappedCode,
      title: 'No pudimos procesar el archivo',
      message: error.message,
    }
  }

  if (error instanceof ApiError) {
    return mapStatusToAnalysisError(error.status)
  }

  if (isAbortError(error)) {
    return copyForAnalysisError('cancelled')
  }

  if (error instanceof Error) {
    if (error.message === ANALYSIS_TIMEOUT_MESSAGE) {
      return copyForAnalysisError('timeout')
    }
    if (error.message === ANALYSIS_ABORT_MESSAGE) {
      return copyForAnalysisError('cancelled')
    }
    if (isNetworkError(error)) {
      return copyForAnalysisError('network')
    }
  }

  return copyForAnalysisError('unknown')
}

function isKnownAnalysisErrorCode(code: string): code is AnalysisErrorCode {
  return Object.prototype.hasOwnProperty.call(ANALYSIS_ERROR_COPY, code)
}

/**
 * Clasifica un error de subida/registro sin exponer el texto crudo de Supabase.
 * Reconoce un rechazo por tamaño solo por patrón acotado.
 */
export function mapUploadError(
  error: unknown,
  fallback: 'upload_failed' | 'record_failed' = 'upload_failed'
): { code: string; message: string } {
  const raw = error instanceof Error ? error.message : ''
  if (
    /too large|larger than|maximum allowed size|payload too large|entity too large|\b413\b/i.test(raw)
  ) {
    const copy = copyForAnalysisError('file_too_large')
    return { code: copy.code, message: copy.message }
  }
  if (fallback === 'record_failed') {
    return {
      code: 'upload_failed',
      message:
        'No pudimos guardar tu análisis. Inténtalo de nuevo en unos minutos; no se descontaron créditos.',
    }
  }
  const copy = copyForAnalysisError('upload_failed')
  return { code: copy.code, message: copy.message }
}
