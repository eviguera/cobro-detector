import path from 'node:path'
import { execFileSync } from 'node:child_process'
import {
  BACKEND_ONLY_KPI_EVENTS,
  FRONTEND_EVENT_CATALOG,
  FUNNEL_KPI_EVENTS,
} from '@/domain/funnel-events'

const FRONTEND_ROOT = path.resolve(__dirname, '../..')
const SCRIPT = path.resolve(FRONTEND_ROOT, 'scripts/audit-funnel-events.mjs')

interface AuditReport {
  ok: boolean
  violations: string[]
  kpiRows: Array<{
    event: string
    status: string
    frontendSites: Array<{ file: string; line: number; props: string[] }>
    rlsInsertAllowedForAuthenticated: boolean
    backendOwner: string | null
  }>
  schema: {
    columns: Array<{ name: string; type: string }>
    rlsEnabled: boolean
    insertPolicy: { name: string; command: string; roles: string; withCheck: string } | null
    selectPolicy: { name: string; command: string; roles: string } | null
    grants: Array<{ action: string; privileges: string; roles: string; definition: string }>
    checks: string[]
    productEventsView: { securityInvoker: boolean; definition: string | null }
    rlsAllowsAuthenticatedInsert: boolean
    grantAllowsAuthenticatedInsert: boolean
  }
  frontendTrackCalls: Array<{ file: string; line: number; event: string; props: string[] }>
  frontendTableCalls: Array<{ file: string; line: number; table: string; method: string }>
  backendTableCalls: Array<{ file: string; line: number; table: string; method: string }>
  posthogCalls: Array<{ file: string; line: number; event: string | null }>
}

function runAudit(args: string[]): { stdout: string; exitCode: number } {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, ...args], {
      cwd: FRONTEND_ROOT,
      encoding: 'utf8',
    })
    return { stdout, exitCode: 0 }
  } catch (error) {
    const err = error as { stdout?: string; status?: number }
    return { stdout: err.stdout ?? '', exitCode: err.status ?? 1 }
  }
}

describe('auditoría ejecutable del funnel (frontend/scripts/audit-funnel-events.mjs)', () => {
  it('corre sobre el working tree sin violaciones y audita los 11 KPIs', () => {
    const { stdout, exitCode } = runAudit(['--json'])
    expect(exitCode).toBe(0)

    const report = JSON.parse(stdout) as AuditReport
    expect(report.ok).toBe(true)
    expect(report.violations).toEqual([])
    expect(report.kpiRows.map((row) => row.event)).toEqual([...FUNNEL_KPI_EVENTS])
    expect(report.kpiRows).toHaveLength(11)

    // 7 KPIs emitidos desde frontend; los 4 de verdad backend no se emiten desde el browser.
    for (const row of report.kpiRows) {
      if (BACKEND_ONLY_KPI_EVENTS.includes(row.event as never)) {
        expect(row.frontendSites).toHaveLength(0)
        expect(row.status).toBe('pendiente backend')
        expect(row.backendOwner).toBeTruthy()
      } else {
        expect(row.frontendSites.length).toBeGreaterThan(0)
        expect(row.status).toBe('emitido por frontend')
        expect(row.rlsInsertAllowedForAuthenticated).toBe(true)
      }
    }
  })

  it('verifica el esquema real de public.events y la vista product_events en schema.sql', () => {
    const report = JSON.parse(runAudit(['--json']).stdout) as AuditReport
    const { schema } = report

    expect(schema.columns.map((column) => column.name)).toEqual([
      'id',
      'user_id',
      'event_type',
      'metadata',
      'created_at',
    ])
    expect(schema.rlsEnabled).toBe(true)
    expect(schema.selectPolicy).toMatchObject({
      name: 'events_select_own',
      command: 'SELECT',
      roles: 'authenticated',
    })
    expect(schema.insertPolicy).toMatchObject({
      name: 'events_insert_own',
      command: 'INSERT',
      roles: 'authenticated',
    })
    expect(schema.insertPolicy?.withCheck).toMatch(/auth\.uid\(\).*=\s*user_id/)
    expect(schema.grants.map((grant) => grant.definition)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('GRANT SELECT, INSERT ON public.events TO authenticated'),
        expect.stringContaining('REVOKE UPDATE, DELETE ON public.events FROM anon, authenticated'),
        expect.stringContaining('REVOKE ALL ON public.events FROM anon'),
      ])
    )
    // Sin CHECK/enum que restrinja event_type en el repo de origin/main.
    expect(schema.checks).toEqual([])
    expect(schema.productEventsView.securityInvoker).toBe(true)
    expect(schema.productEventsView.definition).toMatch(/security_invoker\s*=\s*true/i)
    expect(schema.rlsAllowsAuthenticatedInsert).toBe(true)
    expect(schema.grantAllowsAuthenticatedInsert).toBe(true)
  })

  it('verifica que cada call site usa nombres del catálogo y propiedades permitidas', () => {
    const report = JSON.parse(runAudit(['--json']).stdout) as AuditReport
    const emittedEvents = new Set(report.frontendTrackCalls.map((call) => call.event))

    for (const call of report.frontendTrackCalls) {
      expect(Object.prototype.hasOwnProperty.call(FRONTEND_EVENT_CATALOG, call.event)).toBe(true)
      const definition =
        FRONTEND_EVENT_CATALOG[call.event as keyof typeof FRONTEND_EVENT_CATALOG]
      for (const prop of call.props) {
        expect(definition.properties).toContain(prop)
      }
    }

    // Todos los eventos frontend del catálogo están efectivamente cableados.
    for (const eventName of Object.keys(FRONTEND_EVENT_CATALOG)) {
      expect(emittedEvents.has(eventName)).toBe(true)
    }
  })

  it('verifica que las escrituras del frontend van a events (no a product_events)', () => {
    const report = JSON.parse(runAudit(['--json']).stdout) as AuditReport

    const writes = report.frontendTableCalls.filter((call) =>
      ['insert', 'upsert', 'update', 'delete'].includes(call.method)
    )
    expect(writes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file: 'frontend/src/lib/product-events.ts',
          table: 'events',
          method: 'insert',
        }),
      ])
    )
    expect(writes.every((call) => call.table === 'events')).toBe(true)
  })

  it('reporta el emisor backend existente y los eventos PostHog-only informativos', () => {
    const report = JSON.parse(runAudit(['--json']).stdout) as AuditReport
    expect(report.backendTableCalls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file: 'notification-svc/src/infrastructure/adapters/supabase-event-repository.adapter.ts',
          table: 'events',
          method: 'insert',
        }),
      ])
    )
    expect(report.posthogCalls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file: 'frontend/src/components/analytics/payment-success-tracker.tsx',
          event: null,
        }),
      ])
    )
  })

  it('imprime el reporte legible con el veredicto OK y los 11 KPI', () => {
    const { stdout, exitCode } = runAudit([])
    expect(exitCode).toBe(0)
    expect(stdout).toContain('RESULTADO: OK (0 violaciones, 11 KPIs auditados)')
    expect(stdout).toContain('Policy INSERT: events_insert_own')
    expect(stdout).toContain('CHECK constraints sobre events: ninguno')
    expect(stdout).toContain('Vista product_events: security_invoker=true')
    for (const event of FUNNEL_KPI_EVENTS) {
      expect(stdout).toContain(event)
    }
  })
})
