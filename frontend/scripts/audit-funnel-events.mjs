#!/usr/bin/env node
/**
 * Auditoría ejecutable de instrumentación del funnel en `public.events`.
 *
 * Uso (desde cualquier directorio):
 *   node frontend/scripts/audit-funnel-events.mjs
 *   node frontend/scripts/audit-funnel-events.mjs --ref origin/main
 *   node frontend/scripts/audit-funnel-events.mjs --json
 *
 * - Sin `--ref` analiza el working tree actual.
 * - Con `--ref <git-ref>` analiza el contenido de ese ref vía `git show` (sin
 *   hacer checkout ni tocar el worktree), útil para medir el ANTES real.
 * - Es read-only: no escribe archivos ni ejecuta SQL.
 * - Sale con código 1 si encuentra violaciones (evento fuera de catálogo,
 *   evento backend-only emitido desde frontend, propiedad prohibida o no
 *   permitida, escritura en la vista product_events, o drift de columnas
 *   entre el catálogo y schema.sql).
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const FRONTEND_DIR = path.resolve(__dirname, '..')
const REPO_ROOT = path.resolve(FRONTEND_DIR, '..')
const CATALOG_ABS = path.join(FRONTEND_DIR, 'src/domain/funnel-events.catalog.json')
const SCHEMA_PATH = 'frontend/supabase/schema.sql'
const SERVICE_DIRS = ['payment-svc', 'analysis-svc', 'api-svc', 'admin-svc', 'notification-svc']

function parseArgs(argv) {
  const out = { ref: null, json: false }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--ref') out.ref = argv[++i]
    else if (argv[i] === '--json') out.json = true
  }
  return out
}

const args = parseArgs(process.argv.slice(2))
const catalog = JSON.parse(fs.readFileSync(CATALOG_ABS, 'utf8'))

function walkDir(relDir, acc) {
  const abs = path.join(REPO_ROOT, relDir)
  if (!fs.existsSync(abs)) return
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next') continue
    const rel = path.posix.join(relDir, entry.name)
    if (entry.isDirectory()) walkDir(rel, acc)
    else acc.push(rel)
  }
}

let trackedFiles = []
let resolvedRefSha = null
if (args.ref) {
  resolvedRefSha = execFileSync('git', ['-C', REPO_ROOT, 'rev-parse', args.ref], {
    encoding: 'utf8',
  }).trim()
  trackedFiles = execFileSync('git', ['-C', REPO_ROOT, 'ls-tree', '-r', '--name-only', args.ref], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean)
} else {
  const roots = [
    'frontend/src',
    'frontend/supabase',
    'supabase/migrations',
    ...SERVICE_DIRS.map((dir) => `${dir}/src`),
  ]
  for (const root of roots) walkDir(root, trackedFiles)
  trackedFiles.push(SCHEMA_PATH)
  trackedFiles.push('frontend/src/domain/funnel-events.catalog.json')
}
trackedFiles = Array.from(new Set(trackedFiles))

const cache = new Map()
function readRel(rel) {
  if (cache.has(rel)) return cache.get(rel)
  let content = null
  try {
    if (args.ref) {
      content = execFileSync('git', ['-C', REPO_ROOT, 'show', `${args.ref}:${rel}`], {
        encoding: 'utf8',
        maxBuffer: 30 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
    } else {
      content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8')
    }
  } catch {
    content = null
  }
  cache.set(rel, content)
  return content
}

function stripJsComments(source) {
  let out = ''
  let i = 0
  let state = 'code'
  while (i < source.length) {
    const ch = source[i]
    const next = source[i + 1]
    if (state === 'code') {
      if (ch === '/' && next === '/') {
        out += '  '
        i += 2
        state = 'line'
        continue
      }
      if (ch === '/' && next === '*') {
        out += '  '
        i += 2
        state = 'block'
        continue
      }
      if (ch === "'") { out += ch; i++; state = 'single'; continue }
      if (ch === '"') { out += ch; i++; state = 'double'; continue }
      if (ch === '`') { out += ch; i++; state = 'template'; continue }
      out += ch
      i++
      continue
    }
    if (state === 'line') {
      out += ch === '\n' ? '\n' : ' '
      if (ch === '\n') state = 'code'
      i++
      continue
    }
    if (state === 'block') {
      if (ch === '*' && next === '/') {
        out += '  '
        i += 2
        state = 'code'
        continue
      }
      out += ch === '\n' ? '\n' : ' '
      i++
      continue
    }
    // strings / template literals
    if (ch === '\\') {
      out += ch + (next ?? '')
      i += 2
      continue
    }
    out += ch
    const quote = state === 'single' ? "'" : state === 'double' ? '"' : '`'
    if (ch === quote) state = 'code'
    i++
  }
  return out
}

function stripSqlComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/--[^\n]*/g, (m) => ' '.repeat(m.length))
}

function lineAt(source, index) {
  let line = 1
  for (let i = 0; i < index && i < source.length; i++) {
    if (source[i] === '\n') line++
  }
  return line
}

function findMatching(source, openIndex) {
  const open = source[openIndex]
  const close = open === '{' ? '}' : open === '[' ? ']' : ')'
  let depth = 0
  let quote = null
  for (let i = openIndex; i < source.length; i++) {
    const ch = source[i]
    if (quote) {
      if (ch === '\\') { i++; continue }
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue }
    if (ch === open) depth++
    else if (ch === close) {
      depth--
      if (depth === 0) return i
    }
  }
  return source.length - 1
}

function extractTopLevelKeys(block) {
  const inner = block.slice(1, -1)
  const keys = []
  let depth = 0
  let quote = null
  let current = ''
  const segments = []
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]
    if (quote) {
      current += ch
      if (ch === '\\') { current += inner[i + 1] ?? ''; i++; continue }
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; current += ch; continue }
    if (ch === '{' || ch === '[' || ch === '(') depth++
    if (ch === '}' || ch === ']' || ch === ')') depth--
    if (ch === ',' && depth === 0) {
      segments.push(current)
      current = ''
      continue
    }
    current += ch
  }
  if (current.trim()) segments.push(current)
  for (const segment of segments) {
    const trimmed = segment.trim()
    if (!trimmed || trimmed.startsWith('...')) continue
    const m = trimmed.match(/^([A-Za-z_$][\w$]*)\s*(?::|$)/)
    if (m) keys.push(m[1])
  }
  return keys
}

function findStringCalls(content, functionName) {
  const code = stripJsComments(content)
  const results = []
  const re = new RegExp(`\\b${functionName}\\s*\\(`, 'g')
  let m
  while ((m = re.exec(code))) {
    // Ignorar la definición de la función (p. ej. `export async function trackEvent(`).
    const prefix = code.slice(Math.max(0, m.index - 20), m.index)
    if (/\bfunction\s+$/.test(prefix)) continue
    let idx = m.index + m[0].length
    while (idx < code.length && /\s/.test(code[idx])) idx++
    const quote = code[idx]
    let event = null
    let end = -1
    if (quote === "'" || quote === '"') {
      end = code.indexOf(quote, idx + 1)
      if (end !== -1) event = code.slice(idx + 1, end)
    }
    const props = []
    if (event) {
      let after = end + 1
      while (after < code.length && /\s/.test(code[after])) after++
      if (code[after] === ',') {
        after++
        while (after < code.length && /\s/.test(code[after])) after++
        if (code[after] === '{') {
          const close = findMatching(code, after)
          for (const key of extractTopLevelKeys(code.slice(after, close + 1))) props.push(key)
        }
      }
    }
    results.push({ functionName, event, line: lineAt(code, m.index), props })
  }
  return results
}

function findTableCalls(content, table) {
  const code = stripJsComments(content)
  const results = []
  const re = new RegExp(`\\.from\\s*\\(\\s*(['"])${table}\\1\\s*\\)`, 'g')
  let m
  while ((m = re.exec(code))) {
    const after = code.slice(m.index + m[0].length, m.index + m[0].length + 600)
    const methodMatch = after.match(/\.(insert|select|update|upsert|delete)\s*\(/)
    results.push({
      table,
      line: lineAt(code, m.index),
      method: methodMatch ? methodMatch[1] : 'unknown',
      after,
    })
  }
  return results
}

const isTestFile = (rel) => /\.(test|spec)\.(ts|tsx|js|jsx)$/.test(rel)
const isFrontendSource = (rel) =>
  /^frontend\/src\/.*\.(ts|tsx|js|jsx|mjs)$/.test(rel) && !isTestFile(rel)
const isBackendSource = (rel) =>
  new RegExp(`^(${SERVICE_DIRS.join('|')})/src/.*\\.(ts|js)$`).test(rel) && !isTestFile(rel)

const frontendTrackCalls = []
const frontendTableCalls = []
const backendTableCalls = []
const posthogCalls = []

for (const rel of trackedFiles) {
  if (isFrontendSource(rel)) {
    const content = readRel(rel)
    if (!content) continue
    for (const call of findStringCalls(content, 'trackEvent')) {
      frontendTrackCalls.push({ ...call, file: rel })
    }
    for (const call of findTableCalls(content, 'events')) {
      frontendTableCalls.push({ ...call, file: rel })
    }
    for (const call of findTableCalls(content, 'product_events')) {
      frontendTableCalls.push({ ...call, file: rel })
    }
    if (rel !== 'frontend/src/lib/product-events.ts') {
      for (const call of findStringCalls(content, 'capturePostHogEvent')) {
        posthogCalls.push({ ...call, file: rel })
      }
    }
  }
  if (isBackendSource(rel)) {
    const content = readRel(rel)
    if (!content) continue
    for (const call of findTableCalls(content, 'events')) {
      backendTableCalls.push({ ...call, file: rel })
    }
    for (const call of findTableCalls(content, 'product_events')) {
      backendTableCalls.push({ ...call, file: rel })
    }
  }
}

// SQL: esquema de events en schema.sql (estado final de instalación nueva)
const schemaSql = readRel(SCHEMA_PATH) ?? ''
const schemaNoComments = stripSqlComments(schemaSql)

function extractEventsTableColumns(sql) {
  const re = /CREATE TABLE IF NOT EXISTS public\.events\s*\(/i
  const m = re.exec(sql)
  if (!m) return []
  const start = sql.indexOf('(', m.index)
  const end = findMatching(sql, start)
  const block = sql.slice(start + 1, end)
  const columns = []
  let depth = 0
  let current = ''
  const defs = []
  for (let i = 0; i < block.length; i++) {
    const ch = block[i]
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      defs.push(current)
      current = ''
      continue
    }
    current += ch
  }
  if (current.trim()) defs.push(current)
  for (const def of defs) {
    const trimmed = def.trim()
    const col = trimmed.match(/^"?([a-z_][a-z0-9_]*)"?\s+([A-Za-z][A-Za-z0-9]*)/i)
    if (!col) continue
    if (/^(primary|foreign|unique|check|constraint)$/i.test(col[1])) continue
    columns.push({ name: col[1], type: col[2].toLowerCase(), definition: trimmed.replace(/\s+/g, ' ') })
  }
  return columns
}

const eventsColumns = extractEventsTableColumns(schemaNoComments)
const eventsColumnNames = eventsColumns.map((c) => c.name)

function extractEventsPolicies(sql) {
  const policies = []
  const re = /CREATE POLICY\s+([a-z0-9_]+)\s+ON\s+public\.events\b([\s\S]*?);/gi
  let m
  while ((m = re.exec(sql))) {
    const body = m[2].replace(/\s+/g, ' ').trim()
    const cmd = body.match(/FOR\s+([A-Z]+)/i)
    const roles = body.match(/TO\s+([a-z_,\s]+?)(?:\s+USING|\s+WITH|$)/i)
    const using = body.match(/USING\s+(.*?)(?=\s+WITH CHECK|$)/i)
    const withCheck = body.match(/WITH CHECK\s+(.*)$/i)
    policies.push({
      name: m[1],
      command: cmd ? cmd[1].toUpperCase() : 'ALL',
      roles: roles ? roles[1].trim() : 'public',
      using: using ? using[1].trim() : null,
      withCheck: withCheck ? withCheck[1].trim() : null,
      line: lineAt(sql, m.index),
      definition: `CREATE POLICY ${m[1]} ON public.events${body}`,
    })
  }
  return policies
}

const policies = extractEventsPolicies(schemaNoComments)
const rlsEnabled = /ALTER TABLE public\.events ENABLE ROW LEVEL SECURITY/i.test(schemaNoComments)
const insertPolicy = policies.find((p) => p.command === 'INSERT') ?? null
const selectPolicy = policies.find((p) => p.command === 'SELECT') ?? null

const grants = []
{
  const re = /(GRANT|REVOKE)\s+([^;]+?)\s+ON\s+public\.events\s+(TO|FROM)\s+([^;]+);/gi
  let m
  while ((m = re.exec(schemaNoComments))) {
    grants.push({
      action: m[1].toUpperCase(),
      privileges: m[2].trim(),
      direction: m[3].toUpperCase(),
      roles: m[4].trim(),
      line: lineAt(schemaNoComments, m.index),
      definition: m[0].replace(/\s+/g, ' '),
    })
  }
}

const eventsChecks = []
for (const col of eventsColumns) {
  if (/check/i.test(col.definition)) eventsChecks.push(`columna ${col.name}: ${col.definition}`)
}
{
  const re = /ALTER TABLE\s+public\.events[\s\S]{0,200}?CHECK[\s\S]{0,120};/gi
  let m
  while ((m = re.exec(schemaNoComments))) {
    eventsChecks.push(m[0].replace(/\s+/g, ' '))
  }
}

// Vista product_events: última definición en schema.sql
const viewMatches = [...schemaNoComments.matchAll(/CREATE OR REPLACE VIEW\s+public\.product_events([\s\S]*?);/gi)]
const lastView = viewMatches.length ? viewMatches[viewMatches.length - 1] : null
const viewDefinition = lastView ? lastView[0].replace(/\s+/g, ' ') : null
const viewSecurityInvoker = Boolean(lastView && /security_invoker\s*=\s*true/i.test(lastView[0]))
const viewLine = lastView ? lineAt(schemaNoComments, lastView.index) : null

// Migraciones relevantes (se reportan por nombre, sin asumir orden de aplicación en cloud)
const migrationFiles = trackedFiles
  .filter((f) => /^supabase\/migrations\/.*\.sql$/.test(f))
  .sort()
const eventsMigrationEvidence = migrationFiles
  .map((file) => {
    const sql = readRel(file)
    if (!sql) return null
    const noComments = stripSqlComments(sql)
    if (!/public\.events|product_events/i.test(noComments)) return null
    return {
      file,
      mentionsEvents: true,
      hasInsertPolicy: /CREATE POLICY\s+events_insert_own/i.test(noComments),
      setsProductEventsSecurityInvoker: /CREATE OR REPLACE VIEW\s+public\.product_events[\s\S]*?security_invoker\s*=\s*true/i.test(noComments),
    }
  })
  .filter(Boolean)

// Validaciones
const violations = []
const catalogBugs = []

const frontendEventCatalog = catalog.frontendEvents
const backendConfirmed = catalog.backendConfirmedKpiEvents
const forbidden = new Set(catalog.forbiddenPropertyKeys)

for (const call of frontendTrackCalls) {
  const where = `${call.file}:${call.line}`
  // avoid counting the function definition/import as call: findStringCalls only matches string literal first arg
  if (!call.event) {
    violations.push(`${where}: trackEvent sin nombre literal auditable`)
    continue
  }
  if (!Object.prototype.hasOwnProperty.call(frontendEventCatalog, call.event)) {
    if (Object.prototype.hasOwnProperty.call(backendConfirmed, call.event)) {
      violations.push(`${where}: evento backend-only emitido desde frontend: '${call.event}'`)
    } else if (Object.prototype.hasOwnProperty.call(catalog.legacyAliases, call.event)) {
      violations.push(
        `${where}: nombre legacy '${call.event}' (usar '${catalog.legacyAliases[call.event]}')`
      )
    } else {
      violations.push(`${where}: evento fuera del catálogo: '${call.event}'`)
    }
  }
  const allowed =
    Object.prototype.hasOwnProperty.call(frontendEventCatalog, call.event)
      ? new Set(frontendEventCatalog[call.event].properties)
      : new Set()
  for (const prop of call.props) {
    if (forbidden.has(prop)) {
      violations.push(`${where}: propiedad prohibida (PII/dato sensible) '${prop}' en '${call.event}'`)
    } else if (!allowed.has(prop)) {
      violations.push(`${where}: propiedad no permitida '${prop}' en '${call.event}'`)
    }
  }
}

for (const call of frontendTableCalls) {
  if (call.table === 'product_events' && ['insert', 'upsert', 'update', 'delete'].includes(call.method)) {
    violations.push(
      `${call.file}:${call.line}: escritura en la vista product_events (${call.method}); usar public.events`
    )
  }
}

// canonical insert columns vs schema.sql
if (
  JSON.stringify(catalog.eventsColumns) !== JSON.stringify(eventsColumnNames) ||
  eventsColumnNames.length === 0
) {
  catalogBugs.push(
    `Catálogo eventsColumns=${JSON.stringify(catalog.eventsColumns)} != schema.sql=${JSON.stringify(eventsColumnNames)}`
  )
}
const domainTs = readRel('frontend/src/domain/funnel-events.ts') ?? ''
const productEventsTs = readRel('frontend/src/lib/product-events.ts') ?? ''
if (!/\.from\('events'\)/.test(stripJsComments(productEventsTs))) {
  catalogBugs.push("frontend/src/lib/product-events.ts no inserta explícitamente en .from('events')")
}
if (!/buildEventRow\s*\(/.test(productEventsTs)) {
  catalogBugs.push('frontend/src/lib/product-events.ts no usa buildEventRow()')
}
const buildRowBlockMatch = stripJsComments(domainTs).match(
  /export function buildEventRow[\s\S]*?return\s*\{([\s\S]*?)\}/
)
if (!buildRowBlockMatch) {
  catalogBugs.push('frontend/src/domain/funnel-events.ts: no se encontró buildEventRow()')
} else {
  const keys = extractTopLevelKeys(`{${buildRowBlockMatch[1]}}`)
  for (const col of catalog.insertColumns) {
    if (!keys.includes(col)) {
      catalogBugs.push(`buildEventRow() no incluye la columna requerida '${col}'`)
    }
  }
  for (const key of keys) {
    if (!catalog.eventsColumns.includes(key)) {
      catalogBugs.push(`buildEventRow() escribe columna inexistente en events: '${key}'`)
    }
  }
}
for (const bug of catalogBugs) violations.push(bug)

// KPI table
const rlsAllowsAuthenticatedInsert = Boolean(
  rlsEnabled && insertPolicy && !/\b(anon|public)\b/.test(insertPolicy.roles) && /authenticated/.test(insertPolicy.roles)
)
const grantAllowsAuthenticatedInsert = grants.some(
  (g) =>
    g.action === 'GRANT' &&
    g.direction === 'TO' &&
    /authenticated/.test(g.roles) &&
    /insert/i.test(g.privileges)
)

const kpiRows = catalog.kpiEvents.map((event) => {
  const frontendSites = frontendTrackCalls.filter((c) => c.event === event)
  const backendContract = backendConfirmed[event] ?? null
  const hasFrontend = frontendSites.length > 0
  const legacySites = frontendTrackCalls.filter(
    (c) => catalog.legacyAliases[c.event] === event
  )
  let status
  if (hasFrontend) status = 'emitido por frontend'
  else if (legacySites.length) status = `parcial (legacy: ${legacySites.map((s) => s.event).join(', ')})`
  else if (backendContract) status = 'pendiente backend'
  else status = 'no emitido'

  return {
    event,
    status,
    frontendSites: frontendSites.map((c) => ({
      file: c.file,
      line: c.line,
      props: c.props,
    })),
    legacySites: legacySites.map((c) => ({
      file: c.file,
      line: c.line,
      event: c.event,
    })),
    backendOwner: backendContract ? backendContract.owner : null,
    backendSource: backendContract ? backendContract.source : null,
    writesToEvents: hasFrontend || backendTableCalls.length > 0,
    rlsInsertAllowedForAuthenticated: rlsAllowsAuthenticatedInsert && grantAllowsAuthenticatedInsert,
  }
})

const report = {
  source: args.ref ? `git ref ${args.ref}` : 'working tree',
  ref: args.ref,
  refSha: resolvedRefSha,
  headSha: (() => {
    try {
      return execSyncRead('git', ['-C', REPO_ROOT, 'rev-parse', 'HEAD'])
    } catch {
      return null
    }
  })(),
  catalog: {
    eventsTable: catalog.eventsTable,
    eventsColumns: catalog.eventsColumns,
    insertColumns: catalog.insertColumns,
    kpiEvents: catalog.kpiEvents,
    frontendEvents: Object.keys(frontendEventCatalog),
    backendConfirmedEvents: Object.keys(backendConfirmed),
  },
  schema: {
    columns: eventsColumns,
    rlsEnabled,
    selectPolicy,
    insertPolicy,
    grants,
    checks: eventsChecks,
    productEventsView: {
      line: viewLine,
      securityInvoker: viewSecurityInvoker,
      definition: viewDefinition,
    },
    eventsMigrationEvidence,
    rlsAllowsAuthenticatedInsert,
    grantAllowsAuthenticatedInsert,
  },
  frontendTrackCalls,
  frontendTableCalls: frontendTableCalls.map(({ file, line, table, method }) => ({
    file,
    line,
    table,
    method,
  })),
  backendTableCalls: backendTableCalls.map(({ file, line, table, method }) => ({
    file,
    line,
    table,
    method,
  })),
  posthogCalls: posthogCalls.map(({ file, line, event, props }) => ({
    file,
    line,
    event,
    props,
  })),
  kpiRows,
  violations,
  ok: violations.length === 0,
}

function execSyncRead(cmd, cmdArgs) {
  return execFileSync(cmd, cmdArgs, { encoding: 'utf8' }).trim()
}

if (args.json) {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
} else {
  const lines = []
  lines.push('# Auditoría de instrumentación del funnel en public.events')
  lines.push(`Fuente: ${report.source}${resolvedRefSha ? ` (${resolvedRefSha})` : ''}`)
  lines.push(`HEAD working tree: ${report.headSha ?? 'n/a'}`)
  lines.push('')
  lines.push('## Esquema public.events (SQL de frontend/supabase/schema.sql)')
  lines.push(
    `Columnas (${eventsColumns.length}): ${eventsColumns
      .map((c) => `${c.name} ${c.type.toUpperCase()}`)
      .join(', ')}`
  )
  lines.push(`RLS habilitado: ${rlsEnabled ? 'sí' : 'no'}`)
  lines.push(
    `Policy SELECT: ${
      selectPolicy
        ? `${selectPolicy.name} (FOR ${selectPolicy.command} TO ${selectPolicy.roles} USING ${selectPolicy.using}) [schema.sql:${selectPolicy.line}]`
        : 'NO EXISTE'
    }`
  )
  lines.push(
    `Policy INSERT: ${
      insertPolicy
        ? `${insertPolicy.name} (FOR ${insertPolicy.command} TO ${insertPolicy.roles} WITH CHECK ${insertPolicy.withCheck}) [schema.sql:${insertPolicy.line}]`
        : 'NO EXISTE'
    }`
  )
  lines.push('Grants sobre public.events:')
  for (const g of grants) {
    lines.push(`  - schema.sql:${g.line}: ${g.definition}`)
  }
  lines.push(
    `CHECK constraints sobre events: ${
      eventsChecks.length ? eventsChecks.join(' | ') : 'ninguno (event_type TEXT NOT NULL sin CHECK/enum)'
    }`
  )
  lines.push(
    `Vista product_events: ${
      viewDefinition
        ? `security_invoker=${viewSecurityInvoker ? 'true' : 'FALSE'} [schema.sql:${viewLine}]`
        : 'NO DEFINIDA en schema.sql'
    }`
  )
  lines.push('Migraciones que tocan events/product_events:')
  for (const mig of eventsMigrationEvidence) {
    lines.push(
      `  - ${mig.file}: events_insert_own=${mig.hasInsertPolicy ? 'sí' : 'no'}, product_events security_invoker=true=${mig.setsProductEventsSecurityInvoker ? 'sí' : 'no'}`
    )
  }
  lines.push('')
  lines.push(`## Call sites trackEvent en frontend (${frontendTrackCalls.length})`)
  for (const c of frontendTrackCalls) {
    lines.push(
      `  - ${c.file}:${c.line}  ${c.event}  props=[${c.props.join(', ')}]`
    )
  }
  lines.push('')
  lines.push('## Accesos a tablas de eventos en frontend')
  for (const c of frontendTableCalls) {
    lines.push(`  - ${c.file}:${c.line}  from('${c.table}').${c.method}`)
  }
  lines.push('')
  lines.push('## Accesos a tablas de eventos en microservicios (src)')
  for (const c of backendTableCalls) {
    lines.push(`  - ${c.file}:${c.line}  from('${c.table}').${c.method}`)
  }
  lines.push('')
  lines.push('## Eventos PostHog con nombre literal fuera del helper (informativos, NO escriben en events)')
  for (const c of posthogCalls) {
    lines.push(`  - ${c.file}:${c.line}  ${c.event ?? '(dinámico)'}`)
  }
  lines.push('')
  lines.push(`## Tabla KPI (${kpiRows.length} pasos)`)
  lines.push('| # | evento | estado | call sites frontend | RLS INSERT auth+grant en main | dueño si falta |')
  lines.push('|---|---|---|---|---|---|')
  kpiRows.forEach((row, i) => {
    const sites = row.frontendSites.length
      ? row.frontendSites.map((s) => `${s.file}:${s.line}`).join('<br>')
      : row.legacySites.length
        ? `legacy: ${row.legacySites.map((s) => `${s.event} @ ${s.file}:${s.line}`).join('<br>')}`
        : '—'
    const rls = row.frontendSites.length
      ? row.rlsInsertAllowedForAuthenticated
        ? 'sí'
        : 'no'
      : 'n/a (sin emisor frontend)'
    lines.push(
      `| ${i + 1} | ${row.event} | ${row.status} | ${sites} | ${rls} | ${row.backendOwner ?? (row.frontendSites.length ? '—' : 'ux-frontend')} |`
    )
  })
  lines.push('')
  lines.push(`## Violaciones (${violations.length})`)
  if (violations.length === 0) {
    lines.push('  - ninguna')
  } else {
    for (const v of violations) lines.push(`  - ${v}`)
  }
  lines.push('')
  lines.push(`RESULTADO: ${report.ok ? 'OK' : 'FALLA'} (${violations.length} violaciones, ${kpiRows.length} KPIs auditados)`)
  process.stdout.write(`${lines.join('\n')}\n`)
}

process.exitCode = report.ok ? 0 : 1
