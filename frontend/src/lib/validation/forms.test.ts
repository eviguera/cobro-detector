import { claimTrackingSchema, anomalyFeedbackSchema, CLAIM_STATUSES, FEEDBACK_REASONS } from './forms'
import { getFieldErrors } from './parse'

const UUID = 'f47ac10b-58cc-4372-a567-0e02b2c3d479'

describe('validación de formularios cliente (zod)', () => {
  describe('claimTrackingSchema', () => {
    const valid = {
      analysisId: UUID,
      status: 'sent',
      sentAt: new Date().toISOString(),
      responseAt: null,
      notes: 'Caso 12345, ejecutiva María.',
    }

    it('acepta un seguimiento válido', () => {
      expect(claimTrackingSchema.safeParse(valid).success).toBe(true)
    })

    it('rechaza estados fuera del enum (tipo)', () => {
      const result = claimTrackingSchema.safeParse({ ...valid, status: 'done' })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(getFieldErrors(result.error).status).toMatch(/Estado de reclamo inválido/i)
      }
    })

    it('rechaza notas mayores a 1000 caracteres (longitud)', () => {
      const result = claimTrackingSchema.safeParse({ ...valid, notes: 'x'.repeat(1001) })
      expect(result.success).toBe(false)
    })

    it('acepta notas vacías', () => {
      expect(claimTrackingSchema.safeParse({ ...valid, notes: '' }).success).toBe(true)
    })

    it('rechaza analysisId que no es UUID', () => {
      const result = claimTrackingSchema.safeParse({ ...valid, analysisId: 'abc' })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(getFieldErrors(result.error).analysisId).toMatch(/no es válido/i)
      }
    })

    it('rechaza timestamps inválidos', () => {
      const result = claimTrackingSchema.safeParse({ ...valid, sentAt: 'ayer' })
      expect(result.success).toBe(false)
    })

    it('los estados permitidos son exactamente los 4 del tracker', () => {
      expect(CLAIM_STATUSES).toEqual(['draft', 'sent', 'responded', 'escalated'])
    })
  })

  describe('anomalyFeedbackSchema', () => {
    const valid = {
      analysisId: UUID,
      anomalyKey: 'duplicate_commission:2026-11-02:251300',
      reason: 'legitimate',
      comment: 'Ese cobro sí correspondía al seguro.',
    }

    it('acepta feedback válido', () => {
      expect(anomalyFeedbackSchema.safeParse(valid).success).toBe(true)
    })

    it('rechaza motivos fuera del enum (tipo)', () => {
      const result = anomalyFeedbackSchema.safeParse({ ...valid, reason: 'spam' })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(getFieldErrors(result.error).reason).toMatch(/Motivo inválido/i)
      }
    })

    it('rechaza comentarios mayores a 280 caracteres (longitud)', () => {
      const result = anomalyFeedbackSchema.safeParse({ ...valid, comment: 'c'.repeat(281) })
      expect(result.success).toBe(false)
    })

    it('recorta espacios del comentario', () => {
      const result = anomalyFeedbackSchema.safeParse({ ...valid, comment: '  hola  ' })
      expect(result.success).toBe(true)
      if (result.success) expect(result.data.comment).toBe('hola')
    })

    it('rechaza anomalyKey vacía', () => {
      const result = anomalyFeedbackSchema.safeParse({ ...valid, anomalyKey: '' })
      expect(result.success).toBe(false)
    })

    it('los motivos permitidos coinciden con los del selector', () => {
      expect(FEEDBACK_REASONS).toEqual([
        'not_applicable',
        'legitimate',
        'wrong_amount',
        'already_charged',
        'other',
      ])
    })
  })
})
