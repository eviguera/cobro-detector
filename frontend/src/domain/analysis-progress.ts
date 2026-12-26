/**
 * Etapas REALES del flujo de análisis observables desde el cliente.
 *
 * Flujo verificado en código (sin contrato nuevo de backend):
 *   1. `uploadFileToStorage` (cifrado AES-GCM + subida a Storage)
 *   2. `createAnalysisRecord` (insert en `analyses`) → callback `onUploaded`
 *   3. `POST /v1/analyze` (analysis-svc cobra/verifica crédito y encola en Redis) → 202 → `onQueued`
 *   4. Polling `GET /v1/analyses/:id` → `analysis.status` real en DB
 *      (`'pending'` en cola, `'processing'` worker activo, `'completed'`,
 *       `'awaiting_payment'` o `'error'` terminales).
 *
 * Prohibido inventar pasos de reglas de negocio o de IA que el backend no reporta.
 */
export type AnalysisProgressStage =
  | 'uploading'
  | 'creating_record'
  | 'queueing'
  | 'queued'
  | 'processing'

export interface AnalysisMacroStep {
  id: 'upload' | 'analyze' | 'ready'
  label: string
}

/** Tres macro-etapas honestas para el usuario: subiendo archivo → analizando → listo. */
export const ANALYSIS_MACRO_STEPS: readonly AnalysisMacroStep[] = [
  { id: 'upload', label: 'Subiendo archivo' },
  { id: 'analyze', label: 'Analizando movimientos' },
  { id: 'ready', label: 'Listo' },
]

/** Mensaje único y descriptivo de la etapa actual (apto para role="status" sin ruido). */
export function getStageMessage(stage: AnalysisProgressStage): string {
  switch (stage) {
    case 'uploading':
      return 'Cifrando y subiendo tu cartola de forma segura desde tu navegador.'
    case 'creating_record':
      return 'Cartola subida. Registrando tu análisis para enviarlo al motor.'
    case 'queueing':
      return 'Enviando tu cartola al servicio de análisis para encolar el trabajo.'
    case 'queued':
      return 'Análisis encolado en el servidor: esperando turno de un worker.'
    case 'processing':
      return 'El motor está analizando tus movimientos en este momento.'
  }
}

/** Índice de la macro-etapa activa (0 = subiendo archivo, 1 = analizando; 2 solo al llegar resultado). */
export function stageToMacroIndex(stage: AnalysisProgressStage): 0 | 1 {
  switch (stage) {
    case 'uploading':
    case 'creating_record':
      return 0
    case 'queueing':
    case 'queued':
    case 'processing':
      return 1
  }
}

/**
 * Traduce `status` devuelto por `GET /v1/analyses/:id` a etapa de progreso.
 * Solo refleja estados que analysis-svc escribe realmente (`pending`, `processing`).
 * Estados terminales u otros valores devuelven null (no cambian la etapa de espera).
 */
export function backendStatusToStage(status: string): AnalysisProgressStage | null {
  if (status === 'pending' || status === 'queued') return 'queued'
  if (status === 'processing') return 'processing'
  return null
}

export type MacroStepState = 'completed' | 'current' | 'pending'

export function getMacroStepState(
  stepIndex: number,
  activeMacroIndex: number,
  finished = false
): MacroStepState {
  if (finished || stepIndex < activeMacroIndex) return 'completed'
  if (stepIndex === activeMacroIndex) return 'current'
  return 'pending'
}
