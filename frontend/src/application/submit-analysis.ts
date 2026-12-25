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
} from '@/lib/errors/analysis-errors'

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

export async function submitAnalysis(params: SubmitAnalysisParams): Promise<AnalysisRunResponse> {
  const { file, userId, isPlatino, signal, onUploaded, onQueued } = params

  // 0. Defensa en profundidad: la UI valida antes de invocar, y el caso de uso
  //    vuelve a validar para que un archivo inválido nunca suba bytes ni cree
  //    filas en `analyses`.
  const validation = validateUploadFile({ name: file.name, size: file.size, type: file.type })
  if (!validation.ok) {
    throw new AnalysisUploadError(validation.code, validation.message)
  }

  // 1. Cifrar archivo antes de subir (AES-256-GCM)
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

  const encryptionData = {
    storagePath: upload.storagePath,
    ivBase64: upload.ivBase64,
    encryptionKeyBase64: upload.encryptionKeyBase64,
  }
  const queuedCallback = onQueued
    ? () => notifySafely(onQueued, analysisId)
    : undefined

  try {
    return onQueued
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

    // En un abort (cancelación o timeout) el backend puede seguir procesando:
    // no marcamos error para no pisar un resultado que sí llegue a guardarse.
    const aborted = isAbortError(error)
    if (!aborted) {
      await markAnalysisFailed(analysisId).catch(() => {})
    }

    // Antes se devolvía un resultado "exitoso" con ceros, así que la UI
    // mostraba "Análisis completado" aunque el servicio hubiera fallado.
    // El mensaje se mapea a copy en español; nunca se propaga texto crudo.
    const message = aborted
      ? (error instanceof Error ? error.message : 'aborted')
      : toFacingAnalysisError(error).message
    throw new AnalysisFailedError(analysisId, message)
  }
}
