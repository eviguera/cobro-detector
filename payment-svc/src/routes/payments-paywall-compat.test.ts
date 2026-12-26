import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import crypto from 'node:crypto'
import Fastify from 'fastify'
import type { FastifyInstance } from 'fastify'
import { createPaywallDbDouble, type DbScenario, type PaywallDbDouble } from '../test-support/paywall-db-double.js'

const JWT_SECRET = 'compat-jwt-secret-0123456789abcdef0123456789abcdef'
const MP_SECRET = 'compat-mp-webhook-secret'
const USER_A = crypto.randomUUID()
const USER_B = crypto.randomUUID()

const state = vi.hoisted(() => ({
  db: null as unknown as PaywallDbDouble,
  customClient: null as unknown,
  preferenceCreate: vi.fn(),
  paymentGet: vi.fn(),
  paymentsById: {} as Record<string, Record<string, unknown>>,
  prefCounter: 0,
}))

// Mockeamos EXCLUSIVAMENTE el SDK de MercadoPago (cero llamadas reales a MP) y
// el cliente Supabase. Se usan los adapters, casos de uso, verificación HMAC y
// verificación JWT reales de payment-svc.
vi.mock('mercadopago', () => ({
  MercadoPagoConfig: vi.fn(function () {
    return {}
  }),
  Preference: vi.fn(function () {
    return { create: state.preferenceCreate }
  }),
  Payment: vi.fn(function () {
    return { get: state.paymentGet }
  }),
}))

vi.mock('../infrastructure/adapters/supabase-client.js', () => ({
  // Proxy perezoso: payments.ts instancia el cliente a nivel de módulo, así que
  // cada llamada delega en el `state.db` vigente en ese test (y permite inyectar
  // `state.customClient` para simular fallos puntuales de PostgREST).
  createServiceClient: vi.fn(() => ({
    from: (table: string) => {
      const client = (state.customClient as { from: (t: string) => unknown } | null) ?? state.db.serviceClient()
      return client.from(table)
    },
    rpc: (fn: string, args?: Record<string, unknown>) => state.db.serviceClient().rpc(fn, args),
  })),
}))

process.env.SUPABASE_URL = 'https://paywall-compat.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'compat-service-role-key'
process.env.MERCADOPAGO_ACCESS_TOKEN = 'APP_USR-compat-token'
process.env.MERCADOPAGO_WEBHOOK_SECRET = MP_SECRET
process.env.SUPABASE_JWT_SECRET = JWT_SECRET

const { paymentRoutes } = await import('./payments.js')
const { registerErrorHandling } = await import('../infrastructure/http/error-handler.js')

const ALL_SCENARIOS: DbScenario[] = [
  'pre-paywall-minimal',
  'pre-paywall-aligned',
  'pre-paywall-with-webhook-dedup',
  'post-paywall-20261110',
  'post-paywall-hardened',
]

const POST_PAYWALL_SCENARIOS: DbScenario[] = [
  'post-paywall-20261110',
  'post-paywall-hardened',
]

function tokenFor(userId: string, email: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify({
    sub: userId,
    email,
    role: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + 3600,
  })).toString('base64url')
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${payload}`).digest('base64url')
  return `${header}.${payload}.${sig}`
}

function signedHeaders(paymentId: string) {
  const ts = String(Math.floor(Date.now() / 1000))
  const requestId = `req-${paymentId}`
  const manifest = `id:${paymentId.toLowerCase()};request-id:${requestId};ts:${ts};`
  const v1 = crypto.createHmac('sha256', MP_SECRET).update(manifest).digest('hex')
  return {
    'content-type': 'application/json',
    'x-signature': `ts=${ts},v1=${v1}`,
    'x-request-id': requestId,
  }
}

async function postWebhook(app: FastifyInstance, paymentId: string, extraHeaders: Record<string, string> = {}) {
  const raw = JSON.stringify({ type: 'payment', data: { id: paymentId } })
  return app.inject({
    method: 'POST',
    url: '/v1/webhook',
    headers: { ...signedHeaders(paymentId), ...extraHeaders },
    payload: raw,
  })
}

function configureMpPayment(paymentId: string, overrides: Record<string, unknown>) {
  state.paymentsById[paymentId] = {
    id: paymentId,
    status: 'approved',
    status_detail: 'accredited',
    external_reference: null,
    transaction_amount: 30000,
    currency_id: 'CLP',
    ...overrides,
  }
}

function personalCreditsOf(db: PaywallDbDouble, userId: string): number {
  return db.tables.credits
    .filter((c) => c.user_id === userId && c.company_id == null)
    .reduce((sum, c) => sum + Number(c.total) - Number(c.used), 0)
}

async function createPreference(app: FastifyInstance, userId: string, planKey: string) {
  return app.inject({
    method: 'POST',
    url: '/v1/preferences',
    headers: { authorization: `Bearer ${tokenFor(userId, `${userId.slice(0, 4)}@test.cl`)}` },
    payload: {
      // Intento de suplantación en el body: el server debe imponer el JWT.
      userId: USER_B,
      userEmail: 'victim@example.com',
      userName: 'Test',
      planKey,
      appUrl: 'https://app.cobrodetector.cl',
    },
  })
}

async function postUnlock(app: FastifyInstance, userId: string, analysisId: string, recoverableAmount = 1) {
  return app.inject({
    method: 'POST',
    url: '/v1/unlock',
    headers: { authorization: `Bearer ${tokenFor(userId, `${userId.slice(0, 4)}@test.cl`)}` },
    payload: {
      userId,
      userEmail: `${userId.slice(0, 4)}@test.cl`,
      userName: 'Test',
      analysisId,
      analysisFileName: 'estado.pdf',
      recoverableAmount,
      appUrl: 'https://app.cobrodetector.cl',
    },
  })
}

describe('payment-svc — compatibilidad HTTP + webhook pre/post migración paywall (20261110000200)', () => {
  let app: FastifyInstance

  beforeEach(async () => {
    state.preferenceCreate.mockReset()
    state.paymentGet.mockReset()
    state.paymentsById = {}
    state.prefCounter = 0
    state.customClient = null

    state.preferenceCreate.mockImplementation(async () => {
      state.prefCounter += 1
      return {
        id: `pref-${state.prefCounter}`,
        init_point: `https://www.mercadopago.cl/checkout/v1/redirect?pref_id=pref-${state.prefCounter}`,
        sandbox_init_point: `https://sandbox.mercadopago.com/checkout/v1/redirect?pref_id=pref-${state.prefCounter}`,
      }
    })
    state.paymentGet.mockImplementation(async ({ id }: { id: string | number }) => {
      const found = state.paymentsById[String(id)]
      if (!found) throw new Error('payment not found in MP mock')
      return found
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    app = Fastify({ logger: false })
    registerErrorHandling(app, { service: 'payment-svc' })
    await app.register(paymentRoutes)
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
    vi.restoreAllMocks()
  })

  it.each(ALL_SCENARIOS)('[%s] flujo completo checkout → webhook firmado → acreditación única (con y sin payment_events)', async (scenario) => {
    state.db = createPaywallDbDouble(scenario)
    const db = state.db

    // 1. Crear preferencia (no depende de analyses.plan ni de RPCs de paywall).
    const prefRes = await createPreference(app, USER_A, 'plus')
    expect(prefRes.statusCode).toBe(200)
    const pref = prefRes.json()
    expect(pref).toMatchObject({ preferenceId: 'pref-1', initPoint: expect.stringContaining('pref-1'), init_point: expect.stringContaining('pref-1') })
    expect(pref.orderId).toBeTruthy()

    // Identidad tomada del JWT, no del body (userId en body era USER_B).
    const orderRow = db.tables.orders.find((o) => o.id === pref.orderId)!
    expect(orderRow).toMatchObject({ user_id: USER_A, plan: 'plus', credits_purchased: 2, amount_clp: 30000, status: 'pending', mp_preference_id: 'pref-1' })

    // 2. Webhook aprobado firmado con HMAC real.
    const mpPaymentId = `mp-${crypto.randomUUID().slice(0, 8)}`
    configureMpPayment(mpPaymentId, { external_reference: pref.orderId, transaction_amount: 30000 })
    const wh1 = await postWebhook(app, mpPaymentId)
    expect(wh1.statusCode).toBe(200)
    expect(wh1.json()).toMatchObject({ received: true, status: 'approved' })
    expect(db.tables.orders.find((o) => o.id === pref.orderId)?.status).toBe('paid')
    expect(personalCreditsOf(db, USER_A)).toBe(2)
    expect(personalCreditsOf(db, USER_B)).toBe(0)

    // 3. Replay secuencial y concurrente (5 entregas paralelas): 0 dobles créditos
    //    tanto con RPCs de payment_events como sin ellas (fallback CAS).
    const replays = await Promise.all([
      postWebhook(app, mpPaymentId),
      postWebhook(app, mpPaymentId),
      ...Array.from({ length: 5 }, () => postWebhook(app, mpPaymentId)),
    ])
    for (const r of replays) expect(r.statusCode).toBe(200)
    expect(personalCreditsOf(db, USER_A)).toBe(2)
    expect(db.tables.orders.find((o) => o.id === pref.orderId)?.status).toBe('paid')

    // Eventos de conversión emitidos una sola vez por tipo.
    const types = db.tables.events.filter((e) => e.user_id === USER_A).map((e) => e.event_type).sort()
    expect(types).toEqual(['credits_purchased', 'payment_succeeded'])

    // 4. Orden fuera de secuencia: una notificación `rejected` tardía no degrada una orden `paid`.
    const lateRejectedId = `${mpPaymentId}-late`
    configureMpPayment(lateRejectedId, { external_reference: pref.orderId, status: 'rejected', transaction_amount: 30000 })
    const lateRes = await postWebhook(app, lateRejectedId)
    expect(lateRes.statusCode).toBe(200)
    expect(db.tables.orders.find((o) => o.id === pref.orderId)?.status).toBe('paid')
    expect(personalCreditsOf(db, USER_A)).toBe(2)
  })

  it.each(ALL_SCENARIOS)('[%s] webhook rechaza firma inválida y monto manipulado sin acreditar', async (scenario) => {
    state.db = createPaywallDbDouble(scenario)
    const db = state.db
    const prefRes = await createPreference(app, USER_A, 'plus')
    const orderId = prefRes.json().orderId as string

    // Firma inválida con timestamp fresco.
    const mpBadSig = 'mp-badsig'
    configureMpPayment(mpBadSig, { external_reference: orderId })
    const badSig = await postWebhook(app, mpBadSig, { 'x-signature': `ts=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}` })
    expect(badSig.statusCode).toBe(400)

    // Monto pagado distinto de la orden (1 CLP en vez de 30000).
    const mpBadAmount = 'mp-badamount'
    configureMpPayment(mpBadAmount, { external_reference: orderId, transaction_amount: 1 })
    const badAmount = await postWebhook(app, mpBadAmount)
    expect(badAmount.statusCode).toBeGreaterThanOrEqual(400)

    expect(db.tables.orders.find((o) => o.id === orderId)?.status).toBe('pending')
    expect(personalCreditsOf(db, USER_A)).toBe(0)
  })

  it.each(ALL_SCENARIOS)('[%s] flujo unlock Platino: monto server-side, ownership, CAS webhook unlock_ y replay sin doble efecto', async (scenario) => {
    state.db = createPaywallDbDouble(scenario)
    const db = state.db
    const analysisId = crypto.randomUUID()
    db.seedAnalysis({ id: analysisId, user_id: USER_A, status: 'awaiting_payment', plan: 'platino', recoverable_amount: 50000 })

    // Otro usuario no puede generar preferencia de unlock sobre el análisis ajeno.
    const forbidden = await postUnlock(app, USER_B, analysisId, 50000)
    expect(forbidden.statusCode).toBe(403)
    expect(state.preferenceCreate).not.toHaveBeenCalled()

    // Inexistente → 404 (PGRST116).
    const missing = await postUnlock(app, USER_A, crypto.randomUUID(), 50000)
    expect(missing.statusCode).toBe(404)

    // Dueño: el monto sale de analyses.recoverable_amount (20% de 50000 = 10000),
    // nunca del recoverableAmount del body (1).
    const unlockPref = await postUnlock(app, USER_A, analysisId, 1)
    expect(unlockPref.statusCode).toBe(200)
    expect(unlockPref.json()).toMatchObject({ amount: 10000, init_point: expect.stringContaining('pref-1') })

    // Webhook aprobado para unlock_<analysisId>: marca completed por CAS.
    const mpUnlockId = `mp-unlock-${crypto.randomUUID().slice(0, 6)}`
    configureMpPayment(mpUnlockId, { external_reference: `unlock_${analysisId}`, transaction_amount: 10000 })
    const wh = await postWebhook(app, mpUnlockId)
    expect(wh.statusCode).toBe(200)
    expect(wh.json()).toMatchObject({ received: true, unlock: true, analysisId })
    expect(db.tables.analyses.find((a) => a.id === analysisId)?.status).toBe('completed')

    if (scenario.startsWith('post-paywall')) {
      // Post-paywall: get_analysis_report como authenticated ya entrega los hallazgos
      // y jamás expone las llaves de cifrado.
      const report = await db.authenticatedClient(USER_A).rpc('get_analysis_report', { p_analysis_id: analysisId })
      expect(report.error).toBeNull()
      const json = report.data as Record<string, unknown>
      expect(json.status).toBe('completed')
      expect(json.anomalies).toBeDefined()
      expect(json.raw_data).toBeDefined()
      expect(json.ai_summary).toBe('resumen IA')
      expect('encryption_key_base64' in json).toBe(false)
      expect('encryption_key_iv' in json).toBe(false)

      // Otro usuario NO puede leer el reporte por get_analysis_report (aislamiento).
      const crossRead = await db.authenticatedClient(USER_B).rpc('get_analysis_report', { p_analysis_id: analysisId })
      expect(crossRead.data).toBeNull()
    } else {
      // Pre-paywall: get_analysis_report NO existe todavía (dependencia documentada
      // de analysis-svc/frontend), pero payment-svc completó el unlock sin ella.
      const rpc = await db.authenticatedClient(USER_A).rpc('get_analysis_report', { p_analysis_id: analysisId })
      expect(rpc.error?.code).toBe('PGRST202')
      const direct = await db.authenticatedClient(USER_A).from('analyses').select('status, anomalies').eq('id', analysisId).single()
      expect(direct.error).toBeNull()
      expect(direct.data).toMatchObject({ status: 'completed' })
    }

    // Replay del unlock (incluso sin tabla payment_events) no pisa ni reabre nada.
    const mpCallsBeforeReplay = state.paymentGet.mock.calls.length
    const replay = await postWebhook(app, mpUnlockId)
    expect(replay.statusCode).toBe(200)
    if (db.config.paymentEventsApplied) {
      // Con 20261113100000: corta en is_payment_event_processed antes de llamar a MP.
      expect(replay.json()).toEqual({ received: true, duplicate: true })
      expect(state.paymentGet.mock.calls.length).toBe(mpCallsBeforeReplay)
    } else {
      // Sin 20261113100000 (fallback): consulta a MP pero el CAS de status evita doble efecto.
      expect(replay.json()).toMatchObject({ received: true, unlock: false, analysisId })
    }
    expect(db.tables.analyses.find((a) => a.id === analysisId)?.status).toBe('completed')
  })

  it.each(POST_PAYWALL_SCENARIOS)('[%s] post-paywall: unlock idempotente en completed y bloqueo 409 en estados no pagables', async (scenario) => {
    state.db = createPaywallDbDouble(scenario)
    const db = state.db

    // Usuario plan credits que ya pagó crédito y su análisis está completed:
    // NO se le puede cobrar 20% de success fee encima.
    const completedId = crypto.randomUUID()
    db.seedAnalysis({ id: completedId, user_id: USER_A, status: 'completed', plan: 'credits', recoverable_amount: 80000 })
    const already = await postUnlock(app, USER_A, completedId, 80000)
    expect(already.statusCode).toBe(200)
    expect(already.json()).toEqual({ unlocked: true })
    expect(state.preferenceCreate).not.toHaveBeenCalled()

    // Análisis en processing / pending / error no genera cobro de desbloqueo.
    for (const st of ['processing', 'pending', 'error']) {
      const id = crypto.randomUUID()
      db.seedAnalysis({ id, user_id: USER_A, status: st, plan: 'credits', recoverable_amount: 80000 })
      const res = await postUnlock(app, USER_A, id)
      expect(res.statusCode).toBe(409)
      expect(res.json()).toEqual({ error: 'Analysis is not awaiting payment' })
    }
    expect(state.preferenceCreate).not.toHaveBeenCalled()
  })

  it('POST /v1/unlock ante error real de Supabase (no PGRST116) devuelve 500 y NO 404 ni preferencia (pre y post)', async () => {
    for (const scenario of ['pre-paywall-minimal', 'post-paywall-hardened'] as const) {
      state.db = createPaywallDbDouble(scenario)
      state.preferenceCreate.mockClear()
      const analysisId = crypto.randomUUID()
      state.db.seedAnalysis({ id: analysisId, user_id: USER_A, status: 'awaiting_payment', plan: 'platino', recoverable_amount: 50000 })

      // Simula un error de PostgREST (columna faltante / DB timeout) en la consulta a analyses.
      const realClient = state.db.serviceClient()
      state.customClient = {
        from: (table: string) => {
          if (table === 'analyses') {
            const failing: Record<string, unknown> = {
              select: () => failing,
              eq: () => failing,
              single: async () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }),
            }
            return failing
          }
          return realClient.from(table)
        },
        rpc: realClient.rpc,
      }

      const res = await postUnlock(app, USER_A, analysisId)
      expect(res.statusCode).toBe(500)
      expect(res.json()).toEqual({ error: 'Internal Server Error' })
      expect(state.preferenceCreate).not.toHaveBeenCalled()
      state.customClient = null
    }
  })

  it.each(ALL_SCENARIOS)('[%s] GET /v1/orders/:id aísla por dueño y funciona igual pre/post paywall', async (scenario) => {
    state.db = createPaywallDbDouble(scenario)
    const prefRes = await createPreference(app, USER_A, 'inicial')
    const orderId = prefRes.json().orderId as string

    const owner = await app.inject({
      method: 'GET',
      url: `/v1/orders/${orderId}`,
      headers: { authorization: `Bearer ${tokenFor(USER_A, 'a@test.cl')}` },
    })
    expect(owner.statusCode).toBe(200)
    expect(owner.json()).toMatchObject({ id: orderId, user_id: USER_A, status: 'pending' })

    const other = await app.inject({
      method: 'GET',
      url: `/v1/orders/${orderId}`,
      headers: { authorization: `Bearer ${tokenFor(USER_B, 'b@test.cl')}` },
    })
    expect(other.statusCode).toBe(403)
  })
})
