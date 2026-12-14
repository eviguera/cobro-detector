import { z } from 'zod'

/**
 * Esquemas de validación para los formularios cliente de Supabase directo:
 * seguimiento de reclamos (`claim_tracking`) y feedback de hallazgos
 * (`anomaly_feedback`). RLS de Supabase es la barrera real; esto evita enviar
 * filas malformadas desde el navegador.
 */

export const CLAIM_STATUSES = ['draft', 'sent', 'responded', 'escalated'] as const
export type ClaimStatusValue = (typeof CLAIM_STATUSES)[number]

export const FEEDBACK_REASONS = [
  'not_applicable',
  'legitimate',
  'wrong_amount',
  'already_charged',
  'other',
] as const
export type FeedbackReasonValue = (typeof FEEDBACK_REASONS)[number]

const uuidField = (message: string) => z.uuid({ message })

const timestampField = z
  .string({ error: 'Fecha inválida.' })
  .refine((value) => !Number.isNaN(Date.parse(value)), { message: 'Fecha inválida.' })
  .nullable()
  .optional()

export const claimTrackingSchema = z.object({
  analysisId: uuidField('El análisis no es válido.'),
  status: z.enum(CLAIM_STATUSES, { message: 'Estado de reclamo inválido.' }),
  sentAt: timestampField,
  responseAt: timestampField,
  notes: z
    .string()
    .max(1000, 'Las notas no pueden superar 1000 caracteres.'),
})

export const anomalyFeedbackSchema = z.object({
  analysisId: uuidField('El análisis no es válido.'),
  anomalyKey: z
    .string({ error: 'Hallazgo inválido.' })
    .min(1, 'Hallazgo inválido.')
    .max(200, 'Identificador de hallazgo demasiado largo.'),
  reason: z.enum(FEEDBACK_REASONS, { message: 'Motivo inválido.' }),
  comment: z
    .string()
    .trim()
    .max(280, 'El comentario no puede superar 280 caracteres.'),
})

export type ClaimTrackingInput = z.infer<typeof claimTrackingSchema>
export type AnomalyFeedbackInput = z.infer<typeof anomalyFeedbackSchema>
