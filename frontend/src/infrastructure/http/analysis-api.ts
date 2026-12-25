import { apiFetch, services, ApiError } from './client'
import type { Analysis, AnalysisRunResponse } from '@/domain'
import {
  ANALYSIS_TIMEOUT_MESSAGE,
  AnalysisApiError,
  copyForAnalysisError,
  mapStatusToAnalysisError,
  toFacingAnalysisError,
} from '@/lib/errors/analysis-errors'

const POLL_INTERVAL_MS = 3000
// Un poco menos que el timeout de 2 min del frontend para dejar margen de reacción.
const MAX_ELAPSED_MS = 110_000

interface EncryptionData {
  storagePath: string
  ivBase64: string
  encryptionKeyBase64: string
}

/**
 * Envuelve `apiFetch` para que ningún error de `analysis-svc` llegue crudo a la
 * UI: el status HTTP se mapea a un mensaje en español y el body del servidor
 * (HTML, SQL, stack, paths) se descarta.
 */
async function analysisApiFetch<T>(
  baseUrl: string,
  path: string,
  options: RequestInit = {},
): Promise<T> {
  try {
    return await apiFetch<T>(baseUrl, path, options)
  } catch (error) {
    if (error instanceof ApiError) {
      const mapped = mapStatusToAnalysisError(error.status)
      throw new AnalysisApiError(mapped.code, mapped.message, error.status)
    }
    if (error instanceof Error && error.name === 'AbortError') {
      throw error
    }
    const mapped = toFacingAnalysisError(error)
    throw new AnalysisApiError(mapped.code, mapped.message)
  }
}

function createAbortError(): Error {
  const abortErr = new Error('AbortError') as Error & { name: string }
  abortErr.name = 'AbortError'
  return abortErr
}

/** Espera entre polls que se interrumpe de inmediato si el usuario cancela o expira el timeout. */
function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError())
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      reject(createAbortError())
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export function runAnalysis(
  analysisId: string,
  encryptionData: EncryptionData,
  signal?: AbortSignal,
  onQueued?: () => void,
  onStatusChange?: (status: string) => void,
): Promise<AnalysisRunResponse> {
  return (async () => {
    // 1. Encolar el análisis: el backend devuelve 202 Accepted inmediatamente.
    // Se envían los metadatos de cifrado para que el microservicio pueda
    // descargar, descifrar y eliminar el archivo de Storage.
    await analysisApiFetch<{ analysisId: string; status: string; message: string }>(
      services.analysis.baseUrl,
      '/v1/analyze',
      {
        method: 'POST',
        body: JSON.stringify({
          analysisId,
          storage_path: encryptionData.storagePath,
          encryption_key_iv: encryptionData.ivBase64,
          encryption_key_base64: encryptionData.encryptionKeyBase64,
        }),
        signal,
      },
    )

    // Encolado real confirmado (202). Un fallo del observador no debe abortar
    // el polling ni el análisis.
    if (onQueued) {
      try {
        onQueued()
      } catch {
        // Best-effort.
      }
    }

    // 2. Polling hasta que el análisis termine (completed / awaiting_payment / error).
    const startTime = Date.now()
    for (;;) {
      if (signal?.aborted) {
        throw createAbortError()
      }

      const analysis = await analysisApiFetch<Analysis>(
        services.analysis.baseUrl,
        `/v1/analyses/${analysisId}`,
        { signal },
      )

      if (onStatusChange) {
        try {
          onStatusChange(analysis.status)
        } catch {
          // Observador best-effort: nunca interrumpe el polling.
        }
      }

      if (analysis.status === 'completed' || analysis.status === 'awaiting_payment') {
        return mapAnalysisToResponse(analysis)
      }

      if (analysis.status === 'error') {
        const copy = copyForAnalysisError('unreadable_file')
        throw new AnalysisApiError(copy.code, copy.message)
      }

      // pending / processing / queued: seguir esperando.
      const elapsed = Date.now() - startTime
      if (elapsed >= MAX_ELAPSED_MS) {
        const copy = copyForAnalysisError('timeout')
        throw new AnalysisApiError(copy.code, ANALYSIS_TIMEOUT_MESSAGE)
      }

      await sleepWithSignal(POLL_INTERVAL_MS, signal)
    }
  })()
}

/**
 * Re-ejecuta un análisis que quedó en `error` reutilizando el archivo cifrado
 * que sigue en Storage. El backend lee `storage_path` y las llaves desde la
 * fila (con service role), así que solo hace falta el id: no se vuelve a subir
 * nada. El estado se sigue con `GET /v1/analyses/:id` (la página de detalle ya
 * refresca sola).
 */
export async function rerunAnalysis(analysisId: string): Promise<void> {
  await analysisApiFetch<{ analysisId: string; status: string; message: string }>(
    services.analysis.baseUrl,
    '/v1/analyze',
    {
      method: 'POST',
      body: JSON.stringify({ analysisId }),
    },
  )
}

function mapAnalysisToResponse(analysis: Analysis): AnalysisRunResponse {
  const awaitingPayment = analysis.status === 'awaiting_payment'
  return {
    analysisId: analysis.id,
    status: analysis.status,
    totalTransactions: analysis.total_transactions,
    anomaliesCount: analysis.anomalies_count,
    recoverableAmount: analysis.recoverable_amount,
    summary: analysis.ai_summary ?? '',
    bank: analysis.bank ?? '',
    anomalies: (analysis.anomalies ?? []) as unknown as AnalysisRunResponse['anomalies'],
    awaitingPayment,
    paymentAmount: awaitingPayment ? Math.round(analysis.recoverable_amount * 0.2) : undefined,
  }
}

export function getAnalysis(id: string): Promise<Analysis> {
  return analysisApiFetch<Analysis>(
    services.analysis.baseUrl,
    `/v1/analyses/${id}`,
  )
}
