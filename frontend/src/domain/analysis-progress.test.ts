import {
  ANALYSIS_MACRO_STEPS,
  backendStatusToStage,
  getMacroStepState,
  getStageMessage,
  stageToMacroIndex,
} from './analysis-progress'

describe('analysis-progress — etapas honestas del flujo real', () => {
  it('define exactamente las 3 macro-etapas esperadas (subiendo → analizando → listo)', () => {
    expect(ANALYSIS_MACRO_STEPS.map((s) => s.label)).toEqual([
      'Subiendo archivo',
      'Analizando movimientos',
      'Listo',
    ])
  })

  it('mapea etapas reales a su macro-paso sin pasos inventados', () => {
    expect(stageToMacroIndex('uploading')).toBe(0)
    expect(stageToMacroIndex('creating_record')).toBe(0)
    expect(stageToMacroIndex('queueing')).toBe(1)
    expect(stageToMacroIndex('queued')).toBe(1)
    expect(stageToMacroIndex('processing')).toBe(1)
  })

  it('traduce solo estados reales de analysis-svc y nunca inventa en estados terminales/desconocidos', () => {
    expect(backendStatusToStage('pending')).toBe('queued')
    expect(backendStatusToStage('processing')).toBe('processing')
    expect(backendStatusToStage('completed')).toBeNull()
    expect(backendStatusToStage('awaiting_payment')).toBeNull()
    expect(backendStatusToStage('error')).toBeNull()
    expect(backendStatusToStage('weird-custom')).toBeNull()
  })

  it('calcula estado completed/current/pending para los 3 pasos', () => {
    expect(getMacroStepState(0, 0)).toBe('current')
    expect(getMacroStepState(1, 0)).toBe('pending')
    expect(getMacroStepState(2, 0)).toBe('pending')

    expect(getMacroStepState(0, 1)).toBe('completed')
    expect(getMacroStepState(1, 1)).toBe('current')
    expect(getMacroStepState(2, 1)).toBe('pending')

    expect(getMacroStepState(0, 1, true)).toBe('completed')
    expect(getMacroStepState(1, 1, true)).toBe('completed')
    expect(getMacroStepState(2, 1, true)).toBe('completed')
  })

  it('mensajes de progreso son textos claros no vacíos y no prometen IA ni porcentajes falsos', () => {
    const stages = ['uploading', 'creating_record', 'queueing', 'queued', 'processing'] as const
    for (const s of stages) {
      const msg = getStageMessage(s)
      expect(msg.length).toBeGreaterThan(15)
      expect(msg).not.toMatch(/%/)
      expect(msg).not.toMatch(/Consultando IA/i)
    }
  })
})
