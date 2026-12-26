import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createServiceClient } from '../infrastructure/adapters/supabase-client.js'
import { MercadoPagoGatewayAdapter } from '../infrastructure/adapters/mercadopago-gateway.adapter.js'
import { SupabaseOrderRepositoryAdapter } from '../infrastructure/adapters/supabase-order-repository.adapter.js'
import { SupabaseAnalysisRepositoryAdapter } from '../infrastructure/adapters/supabase-analysis-repository.adapter.js'
import { SupabaseCreditRepositoryAdapter } from '../infrastructure/adapters/supabase-credit-repository.adapter.js'
import { SupabasePaymentEventRepositoryAdapter } from '../infrastructure/adapters/supabase-payment-event-repository.adapter.js'
import { ResilientEventRepositoryAdapter } from '../infrastructure/adapters/resilient-event-repository.adapter.js'
import { SupabaseStrictEventRepositoryAdapter } from '../infrastructure/adapters/supabase-strict-event-repository.adapter.js'
import { CreatePaymentUseCase, CreateUnlockPaymentUseCase } from '../application/create-payment.use-case.js'
import { ProcessWebhookUseCase } from '../application/process-webhook.use-case.js'
import { requireAuth, requireSelfOr403, type AuthUser } from '../security/supabase-jwt.js'

const supabase = createServiceClient()
const paymentGateway = new MercadoPagoGatewayAdapter()
const orderRepo = new SupabaseOrderRepositoryAdapter(supabase)
const analysisRepo = new SupabaseAnalysisRepositoryAdapter(supabase)
const creditRepo = new SupabaseCreditRepositoryAdapter(supabase)
const paymentEventRepo = new SupabasePaymentEventRepositoryAdapter(supabase)
const eventRepo = new ResilientEventRepositoryAdapter(
  new SupabaseStrictEventRepositoryAdapter(supabase),
  { maxAttempts: 3, baseDelayMs: 100, maxDelayMs: 2000 },
)
const createPayment = new CreatePaymentUseCase(paymentGateway, orderRepo, creditRepo)
const createUnlockPayment = new CreateUnlockPaymentUseCase(paymentGateway)
const processWebhook = new ProcessWebhookUseCase(paymentGateway, orderRepo, creditRepo, analysisRepo, paymentEventRepo, eventRepo)

const preferenceSchema = z.object({
  userId: z.string(),
  userEmail: z.email(),
  userName: z.string().nullable(),
  planKey: z.string(),
  appUrl: z.string(),
})

const unlockSchema = z.object({
  userId: z.string(),
  userEmail: z.email(),
  userName: z.string().nullable(),
  analysisId: z.string(),
  analysisFileName: z.string(),
  // recoverableAmount NO se acepta del cliente: el monto se lee de la base
  // (analyses.recoverable_amount), que es la fuente de verdad server-side.
  appUrl: z.string(),
})

export async function paymentRoutes(app: FastifyInstance) {
  app.post('/v1/preferences', {
    preHandler: [requireAuth],
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const parsed = preferenceSchema.safeParse(request.body)
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0].message })
    }

    // HARDENED (2026-11): la identidad SIEMPRE viene del JWT, nunca del body
    // (antes un usuario podía crear preferencias de pago a nombre de otro).
    const user: AuthUser = request.authUser
    const data = {
      ...parsed.data,
      userId: user.id,
      userEmail: user.email || parsed.data.userEmail,
    }

    try {
      const result = await createPayment.execute(data)
      return reply.send(result)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      const clientError = message === 'Plan inválido'
      request.log.error({ err: error }, 'create preference failed')
      return reply.status(clientError ? 400 : 500).send({ error: clientError ? message : 'Internal Server Error' })
    }
  })

  app.post('/v1/webhook', {
    // Límite alto a propósito: MercadoPago reintenta y puede ráfagas de
    // notificaciones; no queremos romper reintentos legítimos.
    config: { rateLimit: { max: 300, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const rawBody = typeof request.body === 'string' ? request.body : JSON.stringify(request.body)
    const signature = (request.headers['x-signature'] as string) ?? null
    // HARDENED (2026-11): MP envía el request-id como HEADER, no en el body.
    const requestId = (request.headers['x-request-id'] as string) ?? undefined

    try {
      const result = await processWebhook.execute(rawBody, signature, requestId)
      return reply.send(result)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      // Errores de cliente/firma → 400. Fallos de infraestructura (DB, RPC,
      // red) → 5xx para que MercadoPago reintente el webhook.
      const clientError = /Firma inválida|Falta firma|Payment ID faltante|Sin referencia externa|externalRef inválido/.test(message)
      request.log.error({ err: error }, 'Webhook processing failed')
      return reply.status(clientError ? 400 : 500).send({ error: clientError ? message : 'Internal Server Error' })
    }
  })

  app.post('/v1/unlock', {
    preHandler: [requireAuth],
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const parsed = unlockSchema.safeParse(request.body)
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0].message })
    }

    // HARDENED (2026-11): identidad del JWT; el análisis debe ser del propio usuario.
    const user: AuthUser = request.authUser
    const data = { ...parsed.data, userId: user.id }

    // El createUnlockPayment adjunta el análisis al pago: valida ownership server-side.
    // Solo columnas base de `analyses` (existen pre y post paywall 20261110000200;
    // no pedimos `plan` ni `credit_consumed_at` para no fallar con PGRST204/42703
    // si `20261110000100` tampoco se aplicó). Se lee con service_role, que no se
    // ve afectado por el REVOKE SELECT de columnas a `authenticated`.
    const { data: analysisRow, error: analysisError } = await supabase
      .from('analyses')
      .select('id, user_id, recoverable_amount, status')
      .eq('id', data.analysisId)
      .single()

    // PGRST116 = ninguna fila. Un error real (DB caída, permisos, drift de schema)
    // NO es un 404: devolver 404 ocultaría una falla de infraestructura al cliente.
    if (analysisError && analysisError.code !== 'PGRST116') {
      request.log.error({ err: analysisError }, 'unlock analysis lookup failed')
      return reply.status(500).send({ error: 'Internal Server Error' })
    }
    if (!analysisRow) {
      return reply.status(404).send({ error: 'Analysis not found' })
    }
    if (analysisRow.user_id !== user.id) {
      return reply.status(403).send({ error: 'Forbidden: analysis belongs to another user' })
    }

    // Un análisis `completed` ya tiene el reporte desbloqueado (tanto pre paywall
    // como en `get_analysis_report`): no se vuelve a cobrar el 20% de success fee
    // (p. ej. a un usuario de plan credits que ya consumió su crédito).
    if (analysisRow.status === 'completed') {
      return reply.send({ unlocked: true })
    }
    // Solo `awaiting_payment` corresponde a pago de desbloqueo Platino; bloqueamos
    // `processing`/`pending`/`error` para no cobrar sobre análisis no listos/fallidos.
    if (typeof analysisRow.status === 'string' && analysisRow.status !== 'awaiting_payment') {
      return reply.status(409).send({ error: 'Analysis is not awaiting payment' })
    }

    try {
      // El monto se calcula con el valor guardado en la base, nunca con el
      // que envía el navegador (antes: 20% de lo que el cliente declarara).
      const result = await createUnlockPayment.execute({
        ...data,
        recoverableAmount: Number(analysisRow.recoverable_amount ?? 0),
      })
      return reply.send(result)
    } catch (error) {
      request.log.error({ err: error }, 'create unlock payment failed')
      return reply.status(500).send({ error: 'Internal Server Error' })
    }
  })

  app.get('/v1/orders/:id', { preHandler: [requireAuth] }, async (request, reply) => {
    const paramsSchema = z.object({ id: z.string().min(1) })
    const parsedParams = paramsSchema.safeParse(request.params ?? {})
    if (!parsedParams.success) {
      return reply.status(400).send({ error: parsedParams.error.issues[0].message })
    }
    const { id } = parsedParams.data
    const order = await orderRepo.findById(id)

    if (!order) {
      return reply.status(404).send({ error: 'Order not found' })
    }

    // HARDENED (2026-11): solo el dueño de la orden puede verla.
    const ok = await requireSelfOr403(request, reply, order.user_id)
    if (!ok) return reply
    return reply.send(order)
  })
}
