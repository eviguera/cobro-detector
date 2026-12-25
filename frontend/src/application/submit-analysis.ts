import {
  uploadFileToStorage,
  createAnalysisRecord,
  deleteAnalysisRecord,
  markAnalysisFailed,
  type UploadResult,
} from '@/infrastructure/adapters/supabase-storage'
import { runAnalysis } from '@/infrastructure/http/analysis-api'
import type { AnalysisRunResponse } from '@/domain'
import { validateUploadFile } from '@/lib/validation/upload-file'
import {
  AnalysisUploadError,
  isAbortError,
  isNoCreditsError,
  mapUploadError,
  toFacingAnalysisError,
  type AnalysisErrorCode,
} from '@/lib/errors/analysis-errors'
import { backendStatusToStage, type AnalysisProgressStage } from '@/domain/analysis-progress'

export class NoCreditsError extends Error {
  constructor() {
    super('Sin créditos disponibles')
    this.name = 'NoCreditsError'
  }
}

export class AnalysisFailedError extends Error {
  constructor(
    public readonly analysisId: string,
    message: string,
    /** Código seguro ya mapeado ('timeout', 'unreadable_file', 'network', etc.). */
    public readonly code?: AnalysisErrorCode,
  ) {
    super(message)
    this.name = 'AnalysisFailedError'
  }
}

export interface SubmitAnalysisParams {
  file: File
  userId: string
  isPlatino: boolean
  signal?: AbortSignal
  /** Se invoca tras subir el archivo cifrado y crear la fila de `analyses`. */
  onUploaded?: (analysisId: string) => void
  /** Se invoca tras aceptar el encolado real en analysis-svc (POST /v1/analyze). */
  onQueued?: (analysisId: string) => void
  /** Se invoca solo cuando cambia una etapa real del flujo (sin timers simulados). */
  onStageChange?: (stage: AnalysisProgressStage) => void
}

/** La telemetría nunca debe romper ni bloquear el flujo de análisis. */
function notifySafely(callback: ((analysisId: string) => void) | undefined, analysisId: string): void {
  if (!callback) return
  try {
    callback(analysisId)
  } catch {
    // Best-effort: ignorar errores del observador.
  }
}

/** Emisor deduplicado: solo notifica cuando la etapa real cambia. */
function createStageEmitter(callback?: (stage: AnalysisProgressStage) => void) {
  let current: AnalysisProgressStage | null = null
  return (stage: AnalysisProgressStage) => {
    if (!callback || stage === current) return
    current = stage
    try {
      callback(stage)
    } catch {
      // Observador de UI best-effort.
    }
  }
}

export async function submitAnalysis(params: SubmitAnalysisParams): Promise<AnalysisRunResponse> {
  const { file, userId, isPlatino, signal, onUploaded, onQueued, onStageChange } = params

  const emitStage = createStageEmitter(onStageChange)

  // 0. Defensa en profundidad: la UI valida antes de invocar, y el caso de uso
  //    vuelve a validar para que un archivo inválido nunca suba bytes ni cree
  //    filas en `analyses`.
  const validation = validateUploadFile({ name: file.name, size: file.size, type: file.type })
  if (!validation.ok) {
    throw new AnalysisUploadError(validation.code, validation.message)
  }

  // 1. Cifrar archivo antes de subir (AES-256-GCM)
  emitStage('uploading')
  let upload: UploadResult
  try {
    upload = await uploadFileToStorage(file, userId)
  } catch (error) {
    const mapped = mapUploadError(error)
    throw new AnalysisUploadError(mapped.code, mapped.message)
  }

  // 2. Crear registro de análisis con metadatos de cifrado y ruta de Storage.
  //    `file_type` usa el MIME canónico de la extensión: si el navegador
  //    entrega `file.type === ''` (común en CSV/XLSX), el worker igualmente
  //    elige el parser correcto (`CompositeParserAdapter` mira `fileType`).
  emitStage('creating_record')
  let analysisId: string
  try {
    analysisId = await createAnalysisRecord(
      userId,
      file.name,
      validation.canonicalMimeType,
      upload.signedUrl,
      isPlatino,
      upload.storagePath,
      upload.ivBase64,
      upload.encryptionKeyBase64,
    )
  } catch (error) {
    const mapped = mapUploadError(error, 'record_failed')
    throw new AnalysisUploadError(mapped.code, mapped.message)
  }

  // Upload real = archivo subido + fila de análisis creada.
  notifySafely(onUploaded, analysisId)
  emitStage('queueing')

  const encryptionData = {
    storagePath: upload.storagePath,
    ivBase64: upload.ivBase64,
    encryptionKeyBase64: upload.encryptionKeyBase64,
  }
  const queuedCallback =
    onQueued || onStageChange
      ? () => {
          if (onQueued) notifySafely(onQueued, analysisId)
          emitStage('queued')
        }
      : undefined

  const statusCallback = onStageChange
    ? (status: string) => {
        const nextStage = backendStatusToStage(status)
        if (nextStage) emitStage(nextStage)
      }
    : undefined

  try {
    if (statusCallback) {
      return await runAnalysis(analysisId, encryptionData, signal, queuedCallback, statusCallback)
    }
    return queuedCallback
      ? await runAnalysis(analysisId, encryptionData, signal, queuedCallback)
      : await runAnalysis(analysisId, encryptionData, signal)
  } catch (error) {
    // Sin créditos: el backend responde 402 y no encola nada. Limpiamos el
    // registro y el archivo para no dejar basura en el historial.
    if (isNoCreditsError(error)) {
      await markAnalysisFailed(analysisId).catch(() => {})
      await deleteAnalysisRecord(analysisId, upload.storagePath).catch(() => {})
      throw new NoCreditsError()
    }

    const facing = toFacingAnalysisError(error)
    const aborted = isAbortError(error)
    // En un abort (cancelación o timeout) o un timeout de espera del cliente
    // el worker puede seguir procesando en el servidor: NO marcamos `error` en
    // `analyses` (mark_analysis_failed pisa pending/processing) para no pisar un
    // resultado que sí va a llegar. El usuario puede seguir en el historial vivo.
    const timedOut = facing.code === 'timeout'
    if (!aborted && !timedOut) {
      await markAnalysisFailed(analysisId).catch(() => {})
    }

    // Antes se devolvía un resultado "exitoso" con ceros, así que la UI
    // mostraba "Análisis completado" aunque el servicio hubiera fallado.
    // El mensaje se mapea a copy en español; nunca se propaga texto crudo.
    const message = aborted
      ? (error instanceof Error ? error.message : 'aborted')
      : facing.message
    const code: AnalysisErrorCode = timedOut || aborted ? 'timeout' : facing.code
    throw new AnalysisFailedError(analysisId, message, code)
  }
}
