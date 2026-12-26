/**
 * Doble en memoria de Supabase/Postgres para probar contratos pre/post migración
 * paywall (`20261110000200_analyses_paywall.sql`) SIN conexión real a Supabase ni
 * a MercadoPago.
 *
 * Modela:
 * - Existencia de columnas según `20261110000100` (schema_align) y `20261110000200`.
 * - Grants por columna en `analyses` y revocación de INSERT/UPDATE/DELETE en `credits`
 *   (`20261109`) para `authenticated`, y bypass de `service_role` (RLS + grants).
 * - RPCs `add_credits` y `confirm_order_paid` (`20261109`, y variante con `status <> 'paid'`
 *   de `20261123`), `record_payment_event` / `is_payment_event_processed` (`20261113100000`),
 *   y `get_analysis_report` / `charge_analysis_credit` / `refund_analysis_credit`
 *   (`20261110000200`, con variante post-`20261123` para paywall solo por `status` y refund
 *   de empresa).
 * - Atomicidad CAS: cada mutación (update / RPC) corre de forma síncrona en una sola
 *   vuelta del event loop, igual que una transacción con row lock en Postgres.
 */
import crypto from 'node:crypto'

export type DbScenario =
  | 'pre-paywall-minimal'
  | 'pre-paywall-aligned'
  | 'pre-paywall-with-webhook-dedup'
  | 'post-paywall-20261110'
  | 'post-paywall-hardened'

export type DbRole = 'service_role' | 'authenticated'

export interface DbError {
  code: string
  message: string
}

// Tipo de retorno explícito para que `declaration: true` de tsc no exponga la
// clase interna anónima ni sus campos privados (TS4094).
export interface DoubleQueryBuilder {
  select(cols?: string, opts?: { count?: string }): DoubleQueryBuilder
  insert(row: Row): DoubleQueryBuilder
  update(row: Row): DoubleQueryBuilder
  delete(): DoubleQueryBuilder
  eq(col: string, value: unknown): DoubleQueryBuilder
  is(col: string, value: unknown): DoubleQueryBuilder
  in(col: string, values: unknown[]): DoubleQueryBuilder
  abortSignal(signal: AbortSignal): DoubleQueryBuilder
  retry(flag: boolean): DoubleQueryBuilder
  limit(n: number): DoubleQueryBuilder
  single(): DoubleQueryBuilder
  maybeSingle(): DoubleQueryBuilder
  then: PromiseLike<{ data: unknown; error: DbError | null; count?: number }>['then']
}

export interface DoubleClient {
  from(table: string): DoubleQueryBuilder
  rpc(fn: string, args?: Record<string, unknown>): Promise<{ data: unknown; error: DbError | null }>
}

type Row = Record<string, unknown>

interface ScenarioConfig {
  schemaAlignApplied: boolean
  paywallApplied: boolean
  paymentEventsApplied: boolean
  storageDriverApplied: boolean
  hardened1123Applied: boolean
}

const SCENARIOS: Record<DbScenario, ScenarioConfig> = {
  // Estado justo después de 20261109 (prod 2026-11-10 temprano): sin columnas plan/credit_consumed_at,
  // sin RPCs de paywall y sin payment_events.
  'pre-paywall-minimal': {
    schemaAlignApplied: false,
    paywallApplied: false,
    paymentEventsApplied: false,
    storageDriverApplied: false,
    hardened1123Applied: false,
  },
  // Pre-paywall con 20261110000100 aplicada (aditiva): columnas plan/credit_consumed_at ya existen,
  // pero NO hay grants recortados ni RPCs de paywall; tampoco payment_events (20261113100000 es posterior).
  'pre-paywall-aligned': {
    schemaAlignApplied: true,
    paywallApplied: false,
    paymentEventsApplied: false,
    storageDriverApplied: false,
    hardened1123Applied: false,
  },
  // Pre-paywall pero con dedup de webhook 20261113100000 aplicada.
  'pre-paywall-with-webhook-dedup': {
    schemaAlignApplied: true,
    paywallApplied: false,
    paymentEventsApplied: true,
    storageDriverApplied: false,
    hardened1123Applied: false,
  },
  // Paywall 20261110000200 aplicado + dedup 20261113100000, antes de 20261123.
  'post-paywall-20261110': {
    schemaAlignApplied: true,
    paywallApplied: true,
    paymentEventsApplied: true,
    storageDriverApplied: false,
    hardened1123Applied: false,
  },
  // Cadena completa posterior: 20261113110000 (storage_driver) + 20261123 + 20261208.
  'post-paywall-hardened': {
    schemaAlignApplied: true,
    paywallApplied: true,
    paymentEventsApplied: true,
    storageDriverApplied: true,
    hardened1123Applied: true,
  },
}

// Columnas otorgadas por 20261110000200 líneas 34-35 y 44-47.
const PAYWALL_INSERT_COLUMNS = [
  'user_id', 'company_id', 'file_name', 'file_type', 'file_url',
  'storage_path', 'encryption_key_iv', 'encryption_key_base64', 'plan',
]

const PAYWALL_SELECT_COLUMNS = [
  'id', 'user_id', 'company_id', 'file_name', 'file_type', 'file_url',
  'bank', 'period_start', 'period_end', 'total_transactions', 'anomalies_count',
  'recoverable_amount', 'status', 'plan', 'created_at', 'updated_at', 'file_deleted_at',
]

const BASE_ANALYSIS_COLUMNS = [
  'id', 'user_id', 'company_id', 'file_name', 'file_type', 'file_url',
  'bank', 'period_start', 'period_end', 'total_transactions', 'anomalies_count',
  'recoverable_amount', 'status', 'raw_data', 'anomalies', 'ai_summary',
  'created_at', 'updated_at',
]

const ALIGN_ANALYSIS_COLUMNS = [
  'storage_path', 'encryption_key_iv', 'encryption_key_base64', 'file_deleted_at',
  'plan', 'credit_consumed_at',
]

const ORDER_COLUMNS = [
  'id', 'user_id', 'company_id', 'plan', 'credits_purchased', 'amount_clp', 'status',
  'payment_provider', 'payment_reference', 'recovered_amount', 'fee_percentage',
  'mp_preference_id', 'mp_payment_id', 'mp_status', 'mp_detail', 'metadata',
  'success_plan_active', 'created_at', 'updated_at',
]

export interface SeedAnalysis {
  id: string
  user_id: string
  company_id?: string | null
  file_name?: string
  status: string
  plan?: string
  recoverable_amount?: number
  credit_consumed_at?: string | null
  anomalies?: unknown[]
  raw_data?: unknown[]
  ai_summary?: string | null
}

export interface SeedOrder {
  id: string
  user_id: string
  plan: string
  credits_purchased: number
  amount_clp: number
  status: string
}

export function createPaywallDbDouble(scenario: DbScenario) {
  const cfg = SCENARIOS[scenario]
  const tables: Record<'orders' | 'analyses' | 'credits' | 'payment_events' | 'events', Row[]> = {
    orders: [],
    analyses: [],
    credits: [],
    payment_events: [],
    events: [],
  }

  function analysisColumns(): string[] {
    return [
      ...BASE_ANALYSIS_COLUMNS,
      ...(cfg.schemaAlignApplied || cfg.paywallApplied ? ALIGN_ANALYSIS_COLUMNS : []),
      ...(cfg.storageDriverApplied ? ['storage_driver'] : []),
    ]
  }

  function paywallSelectColumns(): string[] {
    return [...PAYWALL_SELECT_COLUMNS, ...(cfg.storageDriverApplied ? ['storage_driver'] : [])]
  }

  function paywallInsertColumns(): string[] {
    return [...PAYWALL_INSERT_COLUMNS, ...(cfg.storageDriverApplied ? ['storage_driver'] : [])]
  }

  function rpcMissingError(fn: string): { data: null; error: DbError } {
    return {
      data: null,
      error: {
        code: 'PGRST202',
        message: `Could not find the function public.${fn} in the schema cache`,
      },
    }
  }

  // Sección crítica síncrona: equivale a la transacción atómica de `add_credits`.
  function addCreditsInternal(userId: string, amount: number): void {
    if (amount === 0) return
    const row = tables.credits
      .filter((r) => r.user_id === userId && r.company_id == null)
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))[0]
    if (row) {
      row.total = Number(row.total) + amount
      row.updated_at = new Date().toISOString()
    } else {
      tables.credits.push({
        id: crypto.randomUUID(),
        user_id: userId,
        company_id: null,
        total: amount,
        used: 0,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
    }
  }

  function internalConsumeCredit(userId: string, companyId: string | null): boolean {
    const row = tables.credits.find(
      (r) => r.user_id === userId && (companyId === null ? r.company_id == null : r.company_id === companyId),
    )
    if (!row) return false
    const left = Number(row.total) - Number(row.used)
    if (left <= 0) return false
    row.used = Number(row.used) + 1
    row.updated_at = new Date().toISOString()
    return true
  }

  function projectRow(row: Row, cols: string[] | null, table: string): Row {
    const allCols = table === 'analyses' ? analysisColumns() : table === 'orders' ? ORDER_COLUMNS : Object.keys(row)
    const selected = cols ?? allCols
    const out: Row = {}
    for (const c of selected) {
      if (c in row) out[c] = row[c]
      else if (table === 'analyses' && allCols.includes(c)) out[c] = row[c] ?? null
    }
    return out
  }

  function parseSelectCols(cols?: string | null): string[] | null {
    if (!cols || cols.trim() === '' || cols.trim() === '*') return null
    return cols.split(',').map((c) => c.trim()).filter(Boolean)
  }

  class QueryBuilder implements PromiseLike<{ data: unknown; error: DbError | null; count?: number }> {
    private op: 'select' | 'insert' | 'update' | 'delete' = 'select'
    private payload: Row = {}
    private filters: Array<(row: Row) => boolean> = []
    private cols: string[] | null = null
    private singleMode = false
    private maybeSingleMode = false
    private limitCount: number | null = null
    private exactCount = false

    constructor(
      private readonly table: string,
      private readonly role: DbRole,
      private readonly uid: string | null,
    ) {}

    select(cols?: string, opts?: { count?: string }) {
      if (this.op === 'select') {
        this.cols = parseSelectCols(cols)
        if (opts?.count === 'exact') this.exactCount = true
      } else {
        this.cols = cols === undefined ? null : parseSelectCols(cols)
      }
      return this
    }

    insert(row: Row) {
      this.op = 'insert'
      this.payload = row
      return this
    }

    update(row: Row) {
      this.op = 'update'
      this.payload = row
      return this
    }

    delete() {
      this.op = 'delete'
      return this
    }

    eq(col: string, value: unknown) {
      this.filters.push((row) => row[col] === value)
      return this
    }

    is(col: string, value: unknown) {
      this.filters.push((row) => (value === null ? row[col] == null : row[col] === value))
      return this
    }

    in(col: string, values: unknown[]) {
      this.filters.push((row) => values.includes(row[col]))
      return this
    }

    abortSignal(_signal: AbortSignal) {
      return this
    }

    retry(_flag: boolean) {
      return this
    }

    limit(n: number) {
      this.limitCount = n
      return this
    }

    single() {
      this.singleMode = true
      return this
    }

    maybeSingle() {
      this.maybeSingleMode = true
      return this
    }

    then<TResult1 = { data: unknown; error: DbError | null; count?: number }, TResult2 = never>(
      onfulfilled?: ((value: { data: unknown; error: DbError | null; count?: number }) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ): PromiseLike<TResult1 | TResult2> {
      return Promise.resolve(this.execute()).then(onfulfilled, onrejected)
    }

    // Sección síncrona: mutaciones (CAS) no se intercalan entre callers concurrentes.
    private execute(): { data: unknown; error: DbError | null; count?: number } {
      const rows = this.tableRows()
      if (!rows) {
        return { data: null, error: { code: 'PGRST205', message: `Table public.${this.table} not found` } }
      }

      const knownCols =
        this.table === 'analyses' ? analysisColumns()
        : this.table === 'orders' ? ORDER_COLUMNS
        : this.table === 'credits' ? ['id', 'user_id', 'company_id', 'total', 'used', 'created_at', 'updated_at']
        : null

      if (this.op === 'insert') {
        const keys = Object.keys(this.payload)
        if (knownCols) {
          const unknownCol = keys.find((k) => !knownCols.includes(k))
          if (unknownCol) {
            return { data: null, error: { code: 'PGRST204', message: `Could not find the '${unknownCol}' column of '${this.table}' in the schema cache` } }
          }
        }

        if (this.role === 'authenticated') {
          if (this.table === 'analyses' && cfg.paywallApplied) {
            const allowed = paywallInsertColumns()
            const bad = keys.find((k) => !allowed.includes(k))
            if (bad) {
              return { data: null, error: { code: '42501', message: `permission denied for table analyses (column ${bad})` } }
            }
          } else if (this.table === 'credits') {
            // REVOKE INSERT/UPDATE/DELETE en 20261109_security_hardening.sql:38 (pre y post paywall).
            return { data: null, error: { code: '42501', message: 'permission denied for table credits' } }
          }
        }

        const now = new Date().toISOString()
        const row: Row = { ...this.payload }
        if (this.table === 'analyses') {
          row.id = row.id ?? crypto.randomUUID()
          row.status = row.status ?? 'processing'
          row.recoverable_amount = row.recoverable_amount ?? 0
          row.created_at = row.created_at ?? now
          row.updated_at = now
          if (cfg.schemaAlignApplied || cfg.paywallApplied) {
            row.plan = row.plan ?? 'credits'
            if (row.credit_consumed_at === undefined) row.credit_consumed_at = null
            if (row.plan !== 'credits' && row.plan !== 'platino') {
              return { data: null, error: { code: '23514', message: 'new row violates check constraint "analyses_plan_check"' } }
            }
          }
        } else if (this.table === 'orders') {
          row.id = row.id ?? crypto.randomUUID()
          row.status = row.status ?? 'pending'
          row.created_at = row.created_at ?? now
          row.updated_at = now
        }
        rows.push(row)
        return this.finishSelect([row])
      }

      // RLS para authenticated: solo filas propias (las policies del repo usan auth.uid()).
      const rlsFiltered =
        this.role === 'authenticated' && this.table !== 'events'
          ? rows.filter((r) => r.user_id === this.uid)
          : rows

      if (this.op === 'update' || this.op === 'delete') {
        if (this.role === 'authenticated' && (this.table === 'analyses' || this.table === 'credits')) {
          // Post-paywall analyses no tiene NINGÚN grant UPDATE para authenticated;
          // credits ya tenía UPDATE revocado desde 20261109.
          return { data: null, error: { code: '42501', message: `permission denied for table ${this.table}` } }
        }
        const matched = rlsFiltered.filter((row) => this.filters.every((f) => f(row)))
        if (this.op === 'delete') {
          for (const m of matched) {
            const idx = rows.indexOf(m)
            if (idx >= 0) rows.splice(idx, 1)
          }
          return { data: null, error: null }
        }
        for (const m of matched) Object.assign(m, this.payload)
        return this.finishSelect(matched)
      }

      // SELECT: verificar grants por columna (Postgres exige privilegio en TODAS las
      // columnas de `*`, por eso `select('*')` falla tras REVOKE SELECT por columna).
      const matched = rlsFiltered.filter((row) => this.filters.every((f) => f(row)))
      const requested = this.cols
      if (knownCols && requested) {
        const unknownCol = requested.find((c) => !knownCols.includes(c))
        if (unknownCol) {
          return { data: null, error: { code: '42703', message: `column analyses.${unknownCol} does not exist` } }
        }
      }
      if (this.role === 'authenticated' && this.table === 'analyses' && cfg.paywallApplied) {
        const allowed = paywallSelectColumns()
        const bad = requested === null || requested.some((c) => !allowed.includes(c))
        if (bad) {
          return { data: null, error: { code: '42501', message: 'permission denied for table analyses' } }
        }
      }
      return this.finishSelect(matched)
    }

    private finishSelect(rows: Row[]): { data: unknown; error: DbError | null; count?: number } {
      const sliced = this.limitCount !== null ? rows.slice(0, this.limitCount) : rows
      const count = this.exactCount ? rows.length : undefined
      if (this.singleMode) {
        if (sliced.length !== 1) {
          return {
            data: null,
            error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' },
            ...(count !== undefined ? { count } : {}),
          }
        }
        return { data: projectRow(sliced[0], this.cols, this.table), error: null, ...(count !== undefined ? { count } : {}) }
      }
      if (this.maybeSingleMode) {
        return {
          data: sliced.length > 0 ? projectRow(sliced[0], this.cols, this.table) : null,
          error: null,
          ...(count !== undefined ? { count } : {}),
        }
      }
      return {
        data: sliced.map((r) => projectRow(r, this.cols, this.table)),
        error: null,
        ...(count !== undefined ? { count } : {}),
      }
    }

    private tableRows(): Row[] | null {
      switch (this.table) {
        case 'orders': return tables.orders
        case 'analyses': return tables.analyses
        case 'credits': return tables.credits
        case 'payment_events': return cfg.paymentEventsApplied ? tables.payment_events : null
        case 'events': return tables.events
        default: return null
      }
    }
  }

  function makeClient(role: DbRole, uid: string | null = null): DoubleClient {
    return {
      from(table: string) {
        return new QueryBuilder(table, role, uid)
      },
      async rpc(fn: string, args: Record<string, unknown> = {}): Promise<{ data: unknown; error: DbError | null }> {
        const serviceOnly = (): { data: null; error: DbError } | null =>
          role !== 'service_role'
            ? { data: null, error: { code: '42501', message: `permission denied for function ${fn}` } }
            : null

        switch (fn) {
          case 'add_credits': {
            const denied = serviceOnly()
            if (denied) return denied
            addCreditsInternal(String(args.p_user_id), Number(args.p_amount))
            return { data: null, error: null }
          }

          case 'confirm_order_paid': {
            const denied = serviceOnly()
            if (denied) return denied
            // Transacción única: CAS de orden + add_credits (20261109:161 / 20261123:122).
            const order = tables.orders.find((o) => o.id === args.p_order_id)
            const expected = args.p_expected_status as string | null | undefined
            if (
              !order ||
              (cfg.hardened1123Applied && order.status === 'paid') ||
              (expected != null && order.status !== expected)
            ) {
              return { data: false, error: null }
            }
            order.status = 'paid'
            order.mp_payment_id = args.p_mp_payment_id
            order.mp_status = args.p_mp_status ?? null
            order.mp_detail = args.p_mp_detail ?? null
            order.updated_at = new Date().toISOString()
            addCreditsInternal(String(order.user_id), Number(order.credits_purchased))
            return { data: true, error: null }
          }

          case 'record_payment_event': {
            if (!cfg.paymentEventsApplied) return rpcMissingError(fn)
            const denied = serviceOnly()
            if (denied) return denied
            const exists = tables.payment_events.some((e) => e.mp_payment_id === args.p_mp_payment_id)
            if (exists) return { data: false, error: null }
            tables.payment_events.push({
              id: crypto.randomUUID(),
              mp_payment_id: args.p_mp_payment_id,
              event_type: args.p_event_type,
              order_id: args.p_order_id ?? null,
              analysis_id: args.p_analysis_id ?? null,
              payload: args.p_payload ?? null,
              processed_at: new Date().toISOString(),
            })
            return { data: true, error: null }
          }

          case 'is_payment_event_processed': {
            if (!cfg.paymentEventsApplied) return rpcMissingError(fn)
            const denied = serviceOnly()
            if (denied) return denied
            return {
              data: tables.payment_events.some((e) => e.mp_payment_id === args.p_mp_payment_id),
              error: null,
            }
          }

          case 'get_analysis_report': {
            if (!cfg.paywallApplied) return rpcMissingError(fn)
            // GRANT EXECUTE solo a authenticated (20261110000200:81-82).
            if (role !== 'authenticated' || !uid) {
              return { data: null, error: { code: '42501', message: 'permission denied for function get_analysis_report' } }
            }
            const row = tables.analyses.find((a) => a.id === args.p_analysis_id && a.user_id === uid)
            if (!row) return { data: null, error: null }
            const json: Row = { ...row }
            delete json.encryption_key_base64
            delete json.encryption_key_iv
            const recoverable = Number(row.recoverable_amount ?? 0)
            const unlocked = cfg.hardened1123Applied
              ? row.status === 'completed'
              : row.status === 'completed' || recoverable <= 0
            if (!unlocked) {
              delete json.anomalies
              delete json.raw_data
              delete json.ai_summary
            }
            return { data: json, error: null }
          }

          case 'charge_analysis_credit': {
            if (!cfg.paywallApplied) return rpcMissingError(fn)
            const denied = serviceOnly()
            if (denied) return denied
            // 20261110000200:85-110 / 20261208:406: marca credit_consumed_at como lock
            // idempotente y llama a internal.consume_credit.
            const row = tables.analyses.find((a) => a.id === args.p_analysis_id)
            if (!row || row.credit_consumed_at != null) return { data: 'already', error: null }
            row.credit_consumed_at = new Date().toISOString()
            const companyId = (args.p_company_id as string | null | undefined) ?? null
            if (!internalConsumeCredit(String(row.user_id), companyId)) {
              row.credit_consumed_at = null
              return { data: 'no_credits', error: null }
            }
            return { data: 'charged', error: null }
          }

          case 'refund_analysis_credit': {
            if (!cfg.paywallApplied) return rpcMissingError(fn)
            const denied = serviceOnly()
            if (denied) return denied
            const row = tables.analyses.find((a) => a.id === args.p_analysis_id && a.credit_consumed_at != null)
            if (!row) return { data: false, error: null }
            const companyId = row.company_id as string | null | undefined
            if (!cfg.hardened1123Applied) {
              // Versión original 20261110000200:135-137: no devolvía créditos de empresa.
              if (companyId != null) return { data: false, error: null }
              row.credit_consumed_at = null
              addCreditsInternal(String(row.user_id), 1)
              return { data: true, error: null }
            }
            // Versión 20261123:75-113.
            if (companyId == null) {
              addCreditsInternal(String(row.user_id), 1)
            } else {
              const creditRow = tables.credits.find((c) => c.user_id === row.user_id && c.company_id === companyId)
              if (!creditRow || Number(creditRow.used) <= 0) return { data: false, error: null }
              creditRow.used = Number(creditRow.used) - 1
            }
            row.credit_consumed_at = null
            return { data: true, error: null }
          }

          default:
            return rpcMissingError(fn)
        }
      },
    }
  }

  return {
    scenario,
    config: cfg,
    tables,
    serviceClient: () => makeClient('service_role', null),
    authenticatedClient: (userId: string) => makeClient('authenticated', userId),
    seedAnalysis(seed: SeedAnalysis): Row {
      const now = new Date().toISOString()
      const row: Row = {
        id: seed.id,
        user_id: seed.user_id,
        company_id: seed.company_id ?? null,
        file_name: seed.file_name ?? 'estado.pdf',
        file_type: 'application/pdf',
        file_url: 'https://example.supabase.co/storage/v1/object/sign/analysis-files/x',
        bank: null,
        period_start: null,
        period_end: null,
        total_transactions: 100,
        anomalies_count: (seed.anomalies ?? []).length,
        recoverable_amount: seed.recoverable_amount ?? 0,
        status: seed.status,
        raw_data: seed.raw_data ?? [{ amount: -1000 }],
        anomalies: seed.anomalies ?? [{ type: 'duplicate' }],
        ai_summary: seed.ai_summary === undefined ? 'resumen IA' : seed.ai_summary,
        created_at: now,
        updated_at: now,
      }
      if (cfg.schemaAlignApplied || cfg.paywallApplied) {
        row.storage_path = `${seed.user_id}/${seed.id}.enc`
        row.encryption_key_iv = 'iv-base64'
        row.encryption_key_base64 = 'key-base64'
        row.file_deleted_at = null
        row.plan = seed.plan ?? 'credits'
        row.credit_consumed_at = seed.credit_consumed_at ?? null
      }
      if (cfg.storageDriverApplied) row.storage_driver = 'supabase'
      tables.analyses.push(row)
      return row
    },
    seedOrder(seed: SeedOrder): Row {
      const now = new Date().toISOString()
      const row: Row = {
        id: seed.id,
        user_id: seed.user_id,
        company_id: null,
        plan: seed.plan,
        credits_purchased: seed.credits_purchased,
        amount_clp: seed.amount_clp,
        status: seed.status,
        payment_provider: 'mercadopago',
        fee_percentage: 0,
        mp_preference_id: null,
        mp_payment_id: null,
        mp_status: null,
        mp_detail: null,
        success_plan_active: false,
        created_at: now,
        updated_at: now,
      }
      tables.orders.push(row)
      return row
    },
    seedCredits(userId: string, total: number, used = 0, companyId: string | null = null): void {
      tables.credits.push({
        id: crypto.randomUUID(),
        user_id: userId,
        company_id: companyId,
        total,
        used,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
    },
  }
}

export type PaywallDbDouble = ReturnType<typeof createPaywallDbDouble>
