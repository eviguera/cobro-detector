import { describe, expect, it } from 'vitest'
import crypto from 'node:crypto'
import { SupabaseCreditRepositoryAdapter } from './supabase-credit-repository.adapter.js'
import { SupabaseAnalysisRepositoryAdapter } from './supabase-analysis-repository.adapter.js'
import { createPaywallDbDouble, type DbScenario } from '../../test-support/paywall-db-double.js'

const ALL_SCENARIOS: DbScenario[] = [
  'pre-paywall-minimal',
  'pre-paywall-aligned',
  'pre-paywall-with-webhook-dedup',
  'post-paywall-20261110',
  'post-paywall-hardened',
]

const PRE_PAYWALL_SCENARIOS: DbScenario[] = [
  'pre-paywall-minimal',
  'pre-paywall-aligned',
  'pre-paywall-with-webhook-dedup',
]

const POST_PAYWALL_SCENARIOS: DbScenario[] = [
  'post-paywall-20261110',
  'post-paywall-hardened',
]

function personalLeft(tables: { credits: Array<Record<string, unknown>> }, userId: string): number {
  return tables.credits
    .filter((r) => r.user_id === userId && r.company_id == null)
    .reduce((acc, r) => acc + Number(r.total) - Number(r.used), 0)
}

describe('Compatibilidad de créditos y análisis en payment-svc (pre/post paywall)', () => {
  it.each(ALL_SCENARIOS)('[%s] SupabaseCreditRepositoryAdapter.addCredits acredita atómicamente vía RPC add_credits', async (scenario) => {
    const db = createPaywallDbDouble(scenario)
    const userId = crypto.randomUUID()
    const client = db.serviceClient()
    const adapter = new SupabaseCreditRepositoryAdapter(client as never)

    await adapter.addCredits(userId, 3)
    await adapter.addCredits(userId, 2)

    expect(personalLeft(db.tables, userId)).toBe(5)
  })

  it.each(ALL_SCENARIOS)('[%s] SupabaseCreditRepositoryAdapter.getCredits lee credits con service_role', async (scenario) => {
    const db = createPaywallDbDouble(scenario)
    const userId = crypto.randomUUID()
    db.seedCredits(userId, 4, 1)
    const adapter = new SupabaseCreditRepositoryAdapter(db.serviceClient() as never)

    const credit = await adapter.getCredits(userId)

    expect(credit).toMatchObject({ user_id: userId, total: 4, used: 1 })
  })

  it.each(ALL_SCENARIOS)('[%s] markCompleted hace CAS awaiting_payment->completed con service_role sin depender de plan/credit_consumed_at', async (scenario) => {
    const db = createPaywallDbDouble(scenario)
    const userId = crypto.randomUUID()
    const analysisId = crypto.randomUUID()
    db.seedAnalysis({ id: analysisId, user_id: userId, status: 'awaiting_payment', plan: 'platino', recoverable_amount: 50000 })
    const repo = new SupabaseAnalysisRepositoryAdapter(db.serviceClient() as never)

    const first = await repo.markCompleted(analysisId)
    const replay = await repo.markCompleted(analysisId)

    expect(first).toBe(true)
    expect(replay).toBe(false)
    expect(db.tables.analyses.find((a) => a.id === analysisId)?.status).toBe('completed')
  })

  it.each(ALL_SCENARIOS)('[%s] markCompleted nunca pisa un análisis en error o processing', async (scenario) => {
    const db = createPaywallDbDouble(scenario)
    const userId = crypto.randomUUID()
    const analysisId = crypto.randomUUID()
    db.seedAnalysis({ id: analysisId, user_id: userId, status: 'error' })
    const repo = new SupabaseAnalysisRepositoryAdapter(db.serviceClient() as never)

    await expect(repo.markCompleted(analysisId)).resolves.toBe(false)
    expect(db.tables.analyses.find((a) => a.id === analysisId)?.status).toBe('error')
  })

  it.each(PRE_PAYWALL_SCENARIOS)('[%s] pre-paywall: charge/refund RPC no existen (PGRST202), pero payment-svc no las necesita', async (scenario) => {
    const db = createPaywallDbDouble(scenario)
    const userId = crypto.randomUUID()
    const analysisId = crypto.randomUUID()
    db.seedAnalysis({ id: analysisId, user_id: userId, status: 'awaiting_payment' })

    const charge = await db.serviceClient().rpc('charge_analysis_credit', { p_analysis_id: analysisId, p_company_id: null })
    const refund = await db.serviceClient().rpc('refund_analysis_credit', { p_analysis_id: analysisId })

    expect(charge.error?.code).toBe('PGRST202')
    expect(refund.error?.code).toBe('PGRST202')

    // payment-svc acredita por compra (add_credits) y desbloquea por unlock (status):
    // ninguna de las dos operaciones depende de charge_analysis_credit.
    await new SupabaseCreditRepositoryAdapter(db.serviceClient() as never).addCredits(userId, 2)
    await expect(new SupabaseAnalysisRepositoryAdapter(db.serviceClient() as never).markCompleted(analysisId)).resolves.toBe(true)
    expect(personalLeft(db.tables, userId)).toBe(2)
  })

  it.each(POST_PAYWALL_SCENARIOS)('[%s] post-paywall: charge_analysis_credit descuenta 1 crédito y es idempotente por credit_consumed_at', async (scenario) => {
    const db = createPaywallDbDouble(scenario)
    const userId = crypto.randomUUID()
    const analysisId = crypto.randomUUID()
    db.seedAnalysis({ id: analysisId, user_id: userId, status: 'pending', plan: 'credits' })
    db.seedCredits(userId, 2, 0)
    const svc = db.serviceClient()

    const c1 = await svc.rpc('charge_analysis_credit', { p_analysis_id: analysisId, p_company_id: null })
    const c2 = await svc.rpc('charge_analysis_credit', { p_analysis_id: analysisId, p_company_id: null })

    expect(c1).toEqual({ data: 'charged', error: null })
    expect(c2).toEqual({ data: 'already', error: null })
    expect(personalLeft(db.tables, userId)).toBe(1)
    expect(db.tables.analyses[0].credit_consumed_at).toBeTruthy()
  })

  it.each(POST_PAYWALL_SCENARIOS)('[%s] post-paywall: sin saldo devuelve no_credits y revierte credit_consumed_at (permite reintento tras comprar)', async (scenario) => {
    const db = createPaywallDbDouble(scenario)
    const userId = crypto.randomUUID()
    const analysisId = crypto.randomUUID()
    db.seedAnalysis({ id: analysisId, user_id: userId, status: 'pending', plan: 'credits' })
    db.seedCredits(userId, 1, 1)
    const svc = db.serviceClient()

    const r1 = await svc.rpc('charge_analysis_credit', { p_analysis_id: analysisId, p_company_id: null })
    expect(r1).toEqual({ data: 'no_credits', error: null })
    expect(db.tables.analyses[0].credit_consumed_at).toBeNull()

    // El usuario compra créditos por MercadoPago (payment-svc addCredits) y reintenta:
    await new SupabaseCreditRepositoryAdapter(svc as never).addCredits(userId, 1)
    expect(personalLeft(db.tables, userId)).toBe(1)
    const r2 = await svc.rpc('charge_analysis_credit', { p_analysis_id: analysisId, p_company_id: null })

    expect(r2).toEqual({ data: 'charged', error: null })
    expect(personalLeft(db.tables, userId)).toBe(0)
    expect(db.tables.analyses[0].credit_consumed_at).toBeTruthy()
  })

  it.each(POST_PAYWALL_SCENARIOS)('[%s] post-paywall: refund_analysis_credit devuelve el crédito personal una sola vez', async (scenario) => {
    const db = createPaywallDbDouble(scenario)
    const userId = crypto.randomUUID()
    const analysisId = crypto.randomUUID()
    db.seedAnalysis({ id: analysisId, user_id: userId, status: 'pending', plan: 'credits' })
    db.seedCredits(userId, 1, 0)
    const svc = db.serviceClient()

    await svc.rpc('charge_analysis_credit', { p_analysis_id: analysisId, p_company_id: null })
    expect(personalLeft(db.tables, userId)).toBe(0)

    const f1 = await svc.rpc('refund_analysis_credit', { p_analysis_id: analysisId })
    const f2 = await svc.rpc('refund_analysis_credit', { p_analysis_id: analysisId })

    expect(f1).toEqual({ data: true, error: null })
    expect(f2).toEqual({ data: false, error: null })
    expect(personalLeft(db.tables, userId)).toBe(1)
    expect(db.tables.analyses[0].credit_consumed_at).toBeNull()
  })

  it.each(POST_PAYWALL_SCENARIOS)('[%s] post-paywall: charge/refund tienen EXECUTE revocado para authenticated (solo service_role)', async (scenario) => {
    const db = createPaywallDbDouble(scenario)
    const userId = crypto.randomUUID()
    const analysisId = crypto.randomUUID()
    db.seedAnalysis({ id: analysisId, user_id: userId, status: 'pending', plan: 'credits' })
    db.seedCredits(userId, 1, 0)

    const asUser = db.authenticatedClient(userId)
    const charge = await asUser.rpc('charge_analysis_credit', { p_analysis_id: analysisId, p_company_id: null })
    const refund = await asUser.rpc('refund_analysis_credit', { p_analysis_id: analysisId })

    expect(charge.error?.code).toBe('42501')
    expect(refund.error?.code).toBe('42501')
    expect(personalLeft(db.tables, userId)).toBe(1)
  })

  it('documenta divergencia SQL de refund de empresa: roto en 20261110000200 (devuelve false) y corregido en 20261123', async () => {
    const companyId = crypto.randomUUID()
    const runCompanyRefund = async (scenario: DbScenario) => {
      const db = createPaywallDbDouble(scenario)
      const userId = crypto.randomUUID()
      const analysisId = crypto.randomUUID()
      db.seedAnalysis({ id: analysisId, user_id: userId, company_id: companyId, status: 'processing', plan: 'credits' })
      db.seedCredits(userId, 3, 0, companyId)
      const svc = db.serviceClient()
      await svc.rpc('charge_analysis_credit', { p_analysis_id: analysisId, p_company_id: companyId })
      const refund = await svc.rpc('refund_analysis_credit', { p_analysis_id: analysisId })
      const row = db.tables.credits.find((c) => c.company_id === companyId)!
      return { refund, usedAfter: Number(row.used) }
    }

    const legacy = await runCompanyRefund('post-paywall-20261110')
    expect(legacy.refund.data).toBe(false)
    expect(legacy.usedAfter).toBe(1) // fuga de crédito de empresa en 20261110000200 puro

    const fixed = await runCompanyRefund('post-paywall-hardened')
    expect(fixed.refund.data).toBe(true)
    expect(fixed.usedAfter).toBe(0) // corregido por 20261123000000:75-113
  })

  it('verifica que el doble SÍ enforcea grants por columna post-paywall para authenticated (no es un mock permisivo)', async () => {
    const db = createPaywallDbDouble('post-paywall-20261110')
    const userId = crypto.randomUUID()
    const analysisId = crypto.randomUUID()
    db.seedAnalysis({ id: analysisId, user_id: userId, status: 'completed', recoverable_amount: 1000 })

    const asUser = db.authenticatedClient(userId)

    // select('*') incluye raw_data/anomalies/encryption_key_base64 → revocado por paywall.
    const starSelect = await asUser.from('analyses').select('*').eq('id', analysisId).single()
    expect(starSelect.error?.code).toBe('42501')

    // Insert con `status` (revocado por paywall) → 42501.
    const insertStatus = await asUser.from('analyses').insert({
      user_id: userId, file_name: 'a.pdf', file_type: 'application/pdf', status: 'completed', plan: 'credits',
    }).select('id').single()
    expect(insertStatus.error?.code).toBe('42501')

    // Update directo (REVOKE UPDATE) → 42501.
    const upd = await asUser.from('analyses').update({ status: 'completed' }).eq('id', analysisId).select('id')
    expect(upd.error?.code).toBe('42501')

    // Columnas permitidas SÍ se leen; `plan` inválido viola CHECK.
    const allowed = await asUser.from('analyses').select('id, status, plan, recoverable_amount').eq('id', analysisId).single()
    expect(allowed.error).toBeNull()
    expect(allowed.data).toMatchObject({ id: analysisId, plan: 'credits' })

    const badPlan = await db.serviceClient().from('analyses').insert({
      user_id: userId, file_name: 'b.pdf', file_type: 'application/pdf', plan: 'free',
    }).select('id').single()
    expect(badPlan.error?.code).toBe('23514')
  })

  it('verifica que pre-paywall authenticated aún puede select(*) e insert con status (comportamiento previo al REVOKE)', async () => {
    const db = createPaywallDbDouble('pre-paywall-minimal')
    const userId = crypto.randomUUID()

    const asUser = db.authenticatedClient(userId)
    const inserted = await asUser.from('analyses').insert({
      user_id: userId, file_name: 'a.pdf', file_type: 'application/pdf', status: 'awaiting_payment',
    }).select('id').single()
    expect(inserted.error).toBeNull()

    const star = await asUser.from('analyses').select('*').eq('user_id', userId).single()
    expect(star.error).toBeNull()

    // Pero la columna `plan` NO existe en pre-paywall-minimal (20261110000100 tampoco aplicada).
    const planCol = await db.serviceClient().from('analyses').select('id, plan').limit(1)
    expect(planCol.error?.code).toBe('42703')
  })
})
