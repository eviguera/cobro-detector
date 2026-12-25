# CI main y `Supabase Preview`: diagnóstico y recomendación

- **Fecha:** 2026-12-25
- **Responsable:** `devops-release`
- **Origen:** bot:devops-release
- **Item:** 13
- **Repo:** `eviguera/cobro-detector`
- **Base analizada:** `origin/main` = `7ab518f0c70f135d79bfd1b785bda797b7d8b5b0` (tras rebase de este PR). La base original del análisis fue `4d2373320d8c74d7dc30e324e44e16634a8baa92` (`fix(health): acotar chequeo de Supabase con timeout/sin retries y 503 real en los 4 servicios (#32)`). `origin/main` ya incluye el PR `#31` mergeado en `718079312eaabccfb00150d820bb9a296fab68ae` (2026-12-25T16:34:12Z).

## 1. Resumen

- **`Supabase Preview`** es un check-run emitido por la GitHub App **Supabase** (`app.slug="supabase"`, app id `330661`), **no** por `.github/workflows/ci.yml`.
- En `main` está en `failure` porque el paso `migrate` de la integración compara `supabase/migrations/` con el historial de migraciones remotas del proyecto `mcwqqcngfibhgluvixlu` y encuentra versiones remotas sin archivo local. El summary literal del check es:
  ```
  Remote migration versions not found in local migrations directory.
  ```
- En PRs el mismo check figura `skipped` con el summary literal:
  ```
  Branching is supported only on the Pro plan or above. Upgrade your organization's plan to create a preview branch per PR.
  ```
  Es decir, el proyecto está en plan Hobby/Free y no se crea branch de preview por PR.
- `supabase/` en `origin/main` **solo** contiene `supabase/migrations/` (11 archivos); **no existe** `supabase/config.toml` ni `supabase/config.jsonc`.
- **Riesgo principal:** si el toggle **Deploy to production** de la integración GitHub de Supabase está activo en el dashboard del proyecto `mcwqqcngfibhgluvixlu`, un merge a `main` puede aplicar migraciones automáticamente a la base de producción. No se puede verificar el dashboard sin credenciales; debe verificarlo y, si está activo, apagarlo o desconectar la integración el dueño/CTO.

## 2. Quién emite el check y cómo aparece

El check pertenece a la app `Supabase` (id `330661`), no a un workflow del repo:

```console
$ gh api apps/supabase --jq '{id,slug,name}'
{"id":330661,"slug":"supabase","name":"Supabase"}
```

En `main` actual (`7ab518f`), verificado el 2026-12-25:

```console
$ gh api repos/eviguera/cobro-detector/commits/main/check-runs --jq '.check_runs[] | select(.name | test("Supabase")) | {id,name,conclusion,details_url,summary:.output.summary}'
{"conclusion":"failure","details_url":"https://supabase.com/dashboard/project/mcwqqcngfibhgluvixlu","id":160190871858,"name":"Supabase Preview","summary":"```\nRemote migration versions not found in local migrations directory.\n```"}
```

En `4d23733` (base original del análisis, verificado el 2026-12-25):

```console
$ gh api repos/eviguera/cobro-detector/commits/main/check-runs --jq '.check_runs[] | select(.name | test("Supabase")) | {id,name,app:.app.slug,conclusion,details_url,summary:.output.summary}'
{"app":"supabase","conclusion":"failure","details_url":"https://supabase.com/dashboard/project/mcwqqcngfibhgluvixlu","id":160188755349,"name":"Supabase Preview","summary":"```\nRemote migration versions not found in local migrations directory.\n```"}
```

En `32cc064` (commit de `main` anterior a `#32`), el check-run es el id `152192571822`:

```console
$ gh api repos/eviguera/cobro-detector/commits/32cc064/check-runs --jq '.check_runs[] | select(.name | test("Supabase")) | [.id,.conclusion,.details_url,.output.summary] | @tsv'
152192571822	failure	https://supabase.com/dashboard/project/mcwqqcngfibhgluvixlu	```\nRemote migration versions not found in local migrations directory.\n```
```

El mismo fallo se repite en los commits recientes de `main`:

| Commit | Fecha (commit) | check-run id | Conclusión | Summary |
|---|---|---|---|---|
| `4d23733` | 2026-12-25 13:31:33 -0300 | `160188755349` | `failure` | `Remote migration versions not found in local migrations directory.` |
| `32cc064` | 2026-12-14 22:50:07 -0300 | `152192571822` | `failure` | idem |
| `db82511` | 2026-12-14 22:45:35 -0300 | `152190361725` | `failure` | idem |
| `25b04ee` | 2026-12-14 22:21:11 -0300 | `152178286414` | `failure` | idem |
| `9f3f297` | 2026-12-14 21:24:03 -0300 | `152148089860` | `failure` | idem |
| `820730d` | 2026-12-14 21:01:44 -0300 | `152135719883` | `failure` | idem |
| `4cac633` | 2026-12-14 21:00:59 -0300 | `152135296753` | `failure` | idem |
| `acbe48f` | 2026-12-14 20:57:44 -0300 | `152133503826` | `failure` | idem |
| `07aa6b5` | 2026-12-14 20:54:48 -0300 | `152132316967` | `failure` | idem |
| `c021794` | 2026-12-14 20:52:41 -0300 | `152130644443` | `failure` | idem |
| `a923087` | 2026-12-14 20:48:08 -0300 | `152128116508` | `failure` | idem |

Comando usado por commit (patrón reproducible):

```console
$ for sha in 32cc064 db82511 25b04ee 9f3f297 820730d 4cac633 acbe48f 07aa6b5 c021794 a923087; do
    gh api "repos/eviguera/cobro-detector/commits/$sha/check-runs" \
      --jq '.check_runs[] | select(.name | test("Supabase")) | [.id,.conclusion,.details_url,.output.summary] | @tsv'
  done
```

### En PRs: `skipped` por plan

```console
$ for pr in 25 27 30; do
    sha=$(gh pr view $pr -R eviguera/cobro-detector --json headRefOid --jq .headRefOid)
    gh api "repos/eviguera/cobro-detector/commits/$sha/check-runs" \
      --jq '.check_runs[] | select(.name | test("Supabase")) | {id,name,conclusion,details_url,summary:.output.summary}'
  done
=== PR #25 ===
{"conclusion":"skipped","details_url":"https://supabase.com/dashboard/project/mcwqqcngfibhgluvixlu/branches","id":152132611350,"name":"Supabase Preview","summary":"Branching is supported only on the Pro plan or above. Upgrade your organization's plan to create a preview branch per PR."}
=== PR #27 ===
{"conclusion":"skipped","details_url":"https://supabase.com/dashboard/project/mcwqqcngfibhgluvixlu/branches","id":152177641629,"name":"Supabase Preview","summary":"Branching is supported only on the Pro plan or above. Upgrade your organization's plan to create a preview branch per PR."}
=== PR #30 ===
{"conclusion":"skipped","details_url":"https://supabase.com/dashboard/project/mcwqqcngfibhgluvixlu/branches","id":160181354221,"name":"Supabase Preview","summary":"Branching is supported only on the Pro plan or above. Upgrade your organization's plan to create a preview branch per PR."}
```

PRs verificados: `#25` (head `a6a508a8eb563233867d385f25d4d504bf97b398`, OPEN), `#27` (head `9d82940f157d1b80df86e5b2498905832a7c03fb`, OPEN), `#30` (head `b1fe86bd5204d40f2f1ff35e5c086cd0e6e3c6ab`, MERGED).

## 3. Evidencia del repo y de la configuración de GitHub

### 3.1 Webhooks, deploy keys, secretos, protección de rama

```console
$ gh api repos/eviguera/cobro-detector/hooks --jq length
0
$ gh api repos/eviguera/cobro-detector/keys
[]
$ gh secret list -R eviguera/cobro-detector
OPENCODE_API_KEY	2026-05-21T04:10:14Z
$ gh api repos/eviguera/cobro-detector/branches/main --jq '{name,protected}'
{"name":"main","protected":false}
$ gh api repos/eviguera/cobro-detector/branches/main/protection
{"message":"Branch not protected","documentation_url":"https://docs.github.com/rest/branches/branch-protection#get-branch-protection","status":"404"}gh: Branch not protected (HTTP 404)
$ gh api repos/eviguera/cobro-detector/rulesets
[]
```

Conclusión: no hay webhook de repo, deploy keys, secretos de Supabase en Actions, ni branch protection/ruleset en `main`. La integración de Supabase es una GitHub App instalada fuera de esas listas.

### 3.2 `ci.yml` no toca Supabase CLI ni migraciones

Búsqueda de `supabase` en `origin/main:.github/workflows/ci.yml`:

```console
$ git grep -n -i 'supabase' origin/main -- .github/workflows/ci.yml
origin/main:.github/workflows/ci.yml:76:      NEXT_PUBLIC_SUPABASE_URL: http://127.0.0.1:54321
origin/main:.github/workflows/ci.yml:77:      NEXT_PUBLIC_SUPABASE_ANON_KEY: dummy-anon-key
origin/main:.github/workflows/ci.yml:194:    # estas variables, @supabase/ssr lanza al construir los clientes de login
origin/main:.github/workflows/ci.yml:198:      NEXT_PUBLIC_SUPABASE_URL: http://127.0.0.1:54321
origin/main:.github/workflows/ci.yml:199:      NEXT_PUBLIC_SUPABASE_ANON_KEY: dummy-anon-key
```

No hay `supabase` CLI, `supabase db push`, `supabase link` ni pasos de migraciones; solo variables dummy `NEXT_PUBLIC_SUPABASE_*` para que rendericen tests/build.

En este PR, `ci.yml` fija `runs-on: ubuntu-24.04` en los 5 jobs y agrega el comentario de por qué se fija esa versión (en vez del runner rolling actual). Líneas de `runs-on` resultantes en el worktree:

```console
$ grep -n 'runs-on' .github/workflows/ci.yml
20:    runs-on: ubuntu-24.04
74:    runs-on: ubuntu-24.04
130:    runs-on: ubuntu-24.04
193:    runs-on: ubuntu-24.04
240:    runs-on: ubuntu-24.04
```

Motivo (AGENTS.md línea 8): `CI: Node 22 y ubuntu-24.04 (Playwright no instala deps en 26.04)`.

### 3.3 Contenido de `supabase/` en `origin/main`

```console
$ git ls-tree -r --name-only origin/main supabase/
supabase/migrations/20261109_security_hardening.sql
supabase/migrations/20261110000100_analyses_schema_align.sql
supabase/migrations/20261110000200_analyses_paywall.sql
supabase/migrations/20261113000000_fase0_integridad.sql
supabase/migrations/20261113100000_payment_webhook_idempotency.sql
supabase/migrations/20261113110000_analyses_storage_driver.sql
supabase/migrations/20261119000000_reconcile_product_events.sql
supabase/migrations/20261119000100_db_hardening_scalability.sql
supabase/migrations/20261123000000_db_hardening_fixes.sql
supabase/migrations/20261208000000_db_hardening2_p0.sql
supabase/migrations/20261213000000_db_improvements_security_ux.sql
$ git ls-tree -r --name-only origin/main supabase/ | grep -E 'config\.(toml|jsonc)$' || echo 'NO_CONFIG_FILES'
NO_CONFIG_FILES
```

- **No existe** `supabase/config.toml` ni `supabase/config.jsonc` en `origin/main`.
- PR `#25` agrega `20261214000000_cross_area_rls_upserts.sql`; PR `#27` agrega `20261214000000_hardening_p0_remaining.sql` (ambos abiertos).

### 3.4 Documentación oficial de Supabase (citas textuales)

- <https://supabase.com/docs/guides/deployment/branching>:
  > "You can deploy directly from GitHub on any plan — connect your repository and changes pushed to `main` are automatically deployed to your project. Branching takes this further, adding isolated preview environments for each pull request."
- <https://supabase.com/docs/guides/deployment/branching/github-integration#deploying-changes-to-production>:
  > "Enable the **Deploy to production** option in your GitHub Integration configuration to automatically deploy changes when you push or merge to production branch."
  >
  > Despliega: "New migrations are applied", Edge Functions declaradas en el config file y Storage buckets declarados en el config file. "All other configurations, including API, Auth, and seed files, are ignored by default."
- Misma página, sección **Migrations**:
  > "The `migrate` step compares the files in `supabase/migrations` with the branch's migration history and applies every file without a history entry."
  >
  > "A version in the branch's migration history with no matching file fails the step."
  >
  > "To stop branching from running migrations, set `db.migrations.enabled` to `false` in your config file."
  >
  > "If your repository has no config file, the step only turns on Database Webhooks."
- <https://supabase.com/docs/guides/deployment/branching/configuration#remote-specific-configuration> (también referenciada como `#branch-configuration-with-remotes`):
  > "For persistent branches that need specific settings, you can use a `remotes` entry in your config file. Each remote configuration must reference an existing project ID."
  >
  > "If no remote is declared or the project ID is incorrect, the configuration step is skipped."

**Interpretación:** el error actual de `main` es exactamente el caso "una versión en el historial de migraciones de la rama sin archivo local correspondiente". En ramas persistentes (incluida producción) la configuración del repo solo aplica si hay `[remotes.<nombre>]` con el `project_id` de esa rama; por eso el freno autoritativo para producción es el toggle **Deploy to production** del dashboard, no solo un `config.toml`.

### 3.5 PR #32 y comportamiento real de `/health` (verificado en `origin/main`)

PR `#32` (`4d23733`, 2026-12-25 13:31:33 -0300) cambió los health checks de los 4 servicios. Verificado con `git show origin/main:<archivo>`:

- `api-svc/src/routes/health.ts` líneas 27–35: un error de PostgREST o timeout (`HEALTH_CHECK_TIMEOUT_MS = 3000`, línea 6) deja `checks.supabase = 'down'` y `overall = 'down'`; línea 35: `const statusCode = overall === 'down' ? 503 : 200`. Por lo tanto, un fallo de Supabase ahora responde **HTTP 503** con `status: "down"` y `checks.supabase: "down"` (antes respondía `degraded` + HTTP 200).
- `admin-svc/src/routes/health.ts` líneas 23–31: mismo comportamiento (`down` + HTTP 503 ante error/timeout de Supabase; no tiene estado `degraded`).
- `notification-svc/src/routes/health.ts` líneas 23–38: error/timeout de Supabase → `down` + HTTP 503 (línea 38: `overall === 'down' ? 503 : 200`). Si Supabase responde `ok` pero falta `RESEND_API_KEY`, el estado es `degraded` (línea 36) y el HTTP sigue siendo **200**.
- `payment-svc/src/routes/health.ts` líneas 23–37: igual que `notification-svc`; falta de `MERCADOPAGO_ACCESS_TOKEN` con Supabase `ok` → `degraded` + HTTP 200; error/timeout de Supabase → `down` + HTTP 503.

**Precisión:** el estado `degraded` **no** pasó a devolver 503. Lo que cambió en `#32` es que un error/timeout de Supabase ya no produce `degraded` + 200 sino `down` + 503. `degraded` (solo en `notification-svc` y `payment-svc` por una variable de entorno opcional ausente) sigue devolviendo HTTP 200.

Impacto en el smoke: `scripts/prod-smoke.sh` de `main` (bloque `api_health`, líneas 241–254) exige `HTTP_CODE == "200"` y `HEALTH_STATUS == "ok"`; un `503` ahora falla directamente por código HTTP y un `degraded` 200 falla por `status != "ok"`. El script sigue siendo correcto para detectar ambos casos.

## 4. Coordinación con `datos-supabase` y propiedad de archivos

- `supabase/` (migraciones, config local) es propiedad de `datos-supabase` según `PLAN_EQUIPO_24-7.md` §5.4 y `AGENTS.md`. Este PR **no toca** `supabase/**` ni crea `supabase/config.toml`.
- Se respondió al mail `msg_c96c6ae15cd8` de `datos-supabase` con el reply `msg_e014d911119d`, con la misma evidencia y recomendación de este runbook.
- Los PRs `#25` y `#27` (migraciones abiertas) son de `datos-supabase`; cualquier reconciliación de `supabase_migrations.schema_migrations`, baseline de migraciones o `config.toml` debe ir en su PR, coordinada con CTO.

## 5. Riesgo de `db push` automático a producción

- El proyecto Supabase referenciado por el check es `mcwqqcngfibhgluvixlu` (`details_url="https://supabase.com/dashboard/project/mcwqqcngfibhgluvixlu"`).
- Según la documentación oficial citada en §3.4, si **Deploy to production** está habilitado en la GitHub Integration del dashboard, cada push/merge a la rama de producción `main` ejecuta el workflow de deploy y **aplica las nuevas migraciones** a la base de producción.
- Hoy el paso `migrate` aborta por el drift (`Remote migration versions not found in local migrations directory.`), lo que actúa como freno accidental. Si alguien reconcilia el historial de `schema_migrations` (por ejemplo con reparaciones manuales o un baseline) sin apagar **Deploy to production**, el siguiente merge a `main` podría aplicar SQL automáticamente a producción.
- Eso choca con `PLAN_EQUIPO_24-7.md` §1 regla 1 (producción y SQL solo por CTO con ventana) y con la instrucción explícita de CTO de no habilitar ni cambiar nada que pueda provocar `db push` automático a producción.
- No se puede verificar el estado del toggle sin acceso al dashboard de Supabase; el dueño/CTO debe revisarlo.

Contexto adicional (Item 12, no verificado en este PR): el host `mcwqqcngfibhgluvixlu.supabase.co` (mismo proyecto) estuvo NXDOMAIN entre 16:06–16:20Z del 2026-12-25 y desde ~16:23:10Z resuelve (`104.18.38.10`, `172.64.149.246`); `/health` de `api-svc` pasó de `degraded` a `ok` a las 16:23:21Z. No se verificó la causa ni se modificó nada. Documentado en `docs/runbooks/produccion.md` (ya en `main` desde el merge del PR `#31`, `7180793`).

## 6. Recomendación priorizada

### P0 — Dueño/CTO (dashboard de Supabase, sin credenciales compartidas por chat)

1. Entrar al proyecto `mcwqqcngfibhgluvixlu` → **Project Settings → Integrations → GitHub Integration**.
2. Verificar el estado de **Deploy to production**:
   - Si está activo: **apagarlo** (o, si no se va a usar la integración, **desconectar/desautorizar** la GitHub App Supabase del repo). Esta es la mitigación autoritativa del riesgo de migración automática a producción.
3. No compartir tokens ni credenciales en texto abierto; la acción debe hacerse desde una sesión autenticada del dueño/CTO (o entorno controlado oficial de Supabase).

### P1 — `datos-supabase` (propietario de `supabase/`)

1. Reconciliar/verificar el ledger remoto con acceso controlado y auditoría read-only (p. ej. `scripts/verify-cloud-drift.sql` de su PR) antes de cualquier cambio; no ejecutar `supabase db push` a producción fuera de ventana CTO.
2. Reproducir qué versiones están en `supabase_migrations.schema_migrations` de producción y cuáles faltan en `supabase/migrations/`.
3. Dejar `supabase/migrations/` capaz de levantar una DB vacía de forma reproducible (hoy no crea tablas base como `profiles`, `analyses`, etc. según hallazgos del plan) o documentar el baseline necesario.
4. Si en el futuro se quiere preview branching: requiere plan **Pro o superior** (decisión de costo del dueño), `supabase/config.toml` versionado y baseline reproducible. Mientras no exista esa decisión, no crear `config.toml` con `[remotes]` de producción.

### P2 — Qué NO hacer

- No crear `supabase/config.toml` con `[remotes.production]` ni ejecutar `supabase db push`/`db pull` contra producción sin ventana y aprobación CTO.
- No reparar `supabase_migrations.schema_migrations` en producción solo para "poner verde" el check sin apagar antes **Deploy to production**.
- No asumir que `db.migrations.enabled = false` en `config.toml` frena producción sin confirmar `[remotes]`: la doc oficial indica que en ramas persistentes el paso de configuración se omite si no hay remote declarado; el toggle del dashboard sigue siendo el freno principal.
- No agregar secretos de Supabase a GitHub Actions para este fin.

## 7. Cómo verificarlo en el futuro

```console
# Check-run actual de Supabase Preview en main (conclusión + summary)
gh api repos/eviguera/cobro-detector/commits/main/check-runs \
  --jq '.check_runs[] | select(.name == "Supabase Preview") | {id,name,conclusion,details_url,summary:.output.summary}'

# Quién es la app emisora
gh api apps/supabase --jq '{id,slug,name}'

# Estado de un PR (incluye Supabase Preview)
gh pr checks <PR> -R eviguera/cobro-detector

# Estado de los workflows de CI/Prod Smoke
gh run list -R eviguera/cobro-detector --workflow "CI" --limit 5
gh run list -R eviguera/cobro-detector --workflow "Prod Smoke" --limit 5
```

Interpretación esperada:

- `conclusion: failure` + `Remote migration versions not found in local migrations directory.` → drift del ledger remoto sin reconciliar (estado actual de `main`).
- `conclusion: skipped` + `Branching is supported only on the Pro plan or above...` → plan sin branching (estado actual en PRs).
- `conclusion: success` → integración alineada (requiere decisión y trabajo previo de §6).

## 8. Smoke post-deploy

- Script: `scripts/prod-smoke.sh` **ya está en `main`** desde el merge del PR `#31` (`718079312eaabccfb00150d820bb9a296fab68ae`, 2026-12-25T16:34:12Z). Este PR no lo modifica ni lo duplica. Verificado en `origin/main`:
  ```console
  $ git show origin/main:scripts/prod-smoke.sh | wc -l
  319
  $ git show origin/main:scripts/prod-smoke.sh | grep -nE 'request (GET|OPTIONS|POST|PUT|PATCH|DELETE)'
  164:request GET "$FRONTEND_URL/" "$TIMEOUT" "$BODY" "$HDR"
  185:request GET "$FRONTEND_URL/login" "$TIMEOUT" "$BODY" "$HDR"
  202:request GET "$FRONTEND_URL/dashboard" "$TIMEOUT" "$BODY" "$HDR"
  226:request GET "$API_URL/" "$TIMEOUT" "$BODY" "$HDR"
  245:request GET "$API_URL/health" "$HEALTH_TIMEOUT" "$BODY" "$HDR"
  262:request OPTIONS "$API_URL/v1/keys/probe" "$TIMEOUT" "$BODY" "$HDR" \
  ```
- Workflow: `.github/workflows/prod-smoke.yml` (este PR):
  - `name: Prod Smoke`
  - Disparadores: `workflow_dispatch`, `workflow_run` sobre el workflow `CI` con `types: [completed]`, `branches: [main]`, condicionado a `github.event.workflow_run.conclusion == 'success'`, y `schedule` cada 6 h (`'15 */6 * * *'`). Solo corre en `main`/dispatch/schedule.
  - `permissions: contents: read` (sin write tokens).
  - `runs-on: ubuntu-24.04`.
  - `concurrency` por workflow/ref con `cancel-in-progress: false`.
  - `actions/checkout@v4` con `ref: ${{ github.event.workflow_run.head_sha || github.sha }}`: en `workflow_run` prueba exactamente el commit de `main` que el CI acaba de validar (el filtro `branches: [main]` excluye PRs de otras ramas); en `workflow_dispatch`/`schedule`, `github.sha` es el último commit de `main`.
  - Verifica existencia de `scripts/prod-smoke.sh` (guarda defensiva), ejecuta `bash scripts/prod-smoke.sh` (solo GET/OPTIONS de lectura; el script devuelve exit 1 si hay algún `FAIL`), propaga el exit code y agrega la salida a `$GITHUB_STEP_SUMMARY`.
- **Dependencia pendiente:** ninguna. El PR `#31` ya está mergeado en `main` (`7180793`) y `scripts/prod-smoke.sh` está disponible, por lo que el workflow puede ejecutarse al mergear este PR, por `workflow_dispatch` o por `schedule`.
- Rollback: cerrar/revertir este PR; no modifica producción ni secrets.
