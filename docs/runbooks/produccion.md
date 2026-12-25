# Mapa real de producción — CobroDetector

- **Origen:** bot:devops-release
- **Item:** 12
- **Fecha de verificación:** 2026-12-25 (UTC, ~16:06–16:20)
- **Responsable:** `devops-release` (Equipo CTO 24/7 · CobroDetector)
- **Alcance:** estado real de producción de CobroDetector: proyectos Vercel, URLs públicas, alias, SSO, DNS de Supabase, CORS, variables de entorno (solo nombres y targets), Redis, monitoreo y script de smoke reusable. No se modificó producción ni se desencriptaron variables de entorno.

> **Nota de re-verificación (2026-12-25T16:17–16:24Z):** el estado descrito en la tarea (UTC ~16:06–16:16) fue re-verificado contra el repositorio y contra producción, y cambiaron dos cosas durante la ventana:
>
> 1. **Nuevo deploy de producción:** `main` avanzó a `582c6d1fcc10413b8734a4ce19afe0458c1952ca` (`fix(analysis-svc): resolver Workbook de exceljs para ESM nativo y test real (#30)`). Vercel creó los deploys de producción `cobro-detector` y `api-svc` a las `2026-12-25T16:17:55Z`, `READY` a las `16:18:22–16:18:49Z`; los alias apuntan a ese deploy.
> 2. **Supabase pasó de NXDOMAIN a resolver:** entre las `16:20:20Z` y las `16:23:10Z`, `mcwqqcngfibhgluvixlu.supabase.co` pasó de `NXDOMAIN` a `NOERROR` con A records, y `GET https://api-svc-ten.vercel.app/health` pasó de `{"status":"degraded",...,"checks":{"supabase":"degraded"}}` a `{"status":"ok",...,"checks":{"supabase":"ok"}}`. No se observaron cambios en las env vars de Vercel ni nuevos deploys posteriores a las `16:17:55Z`; la causa del cambio no fue verificada (no fue realizada por este worker). El CORS del frontend hacia `api-svc` sigue fallando.
>
> El documento conserva la evidencia literal de cada momento con su timestamp; los estados que eran ciertos a las 16:06–16:20Z se marcan como tales cuando cambiaron.

---

## 1. Resumen ejecutivo

| Pieza | URL pública real / estado | Despliegue actual |
|---|---|---|
| Frontend (`frontend/`) | **https://project-qtyiz.vercel.app** — `GET /` → **HTTP 200** (`<title>CobroDetector · Detecta cobros injustificados de tu banco</title>`), `GET /login` → **HTTP 200**, `GET /dashboard` y `/precios` → **HTTP 307** `location: /login`. | Proyecto Vercel `cobro-detector` (`prj_fdK5ePHSjJddkoD1p88W1yFYifva`), `rootDirectory=frontend`, framework `Next.js`, Node `24.x`. Último deploy prod al inicio de la verificación: `dpl_36BhswoXC36ZfJzG4kiCLZDNNxxK`, SHA `32cc06464e98759b8579185ac6d6cc63b249d4c7`, creado `2026-12-15T01:50:39Z`. Nuevo deploy prod observado a las `2026-12-25T16:17:55Z`: `dpl_Aepv6i4V1qZSVPXA76YhJHPw5meN`, SHA `582c6d1fcc10413b8734a4ce19afe0458c1952ca`, `READY`. |
| `api-svc` | **https://api-svc-ten.vercel.app** — `GET /` → **HTTP 200** `{"service":"api-svc","version":"1.0.0","endpoints":["/health","/v1/verify","/v1/keys/:userId"]}`; `GET /health` → **HTTP 200**; a las 16:15–16:20Z `{"status":"degraded",...,"checks":{"supabase":"degraded"}}` (~7.3 s) y a las 16:23:21Z `{"status":"ok",...,"checks":{"supabase":"ok"}}` (~0.43–0.49 s); `POST /v1/verify` con `{"apiKey":"probe-invalid-key"}` → **HTTP 401** `{"authenticated":false}`. Roles/CORS: preflight `OPTIONS` desde `https://project-qtyiz.vercel.app` → **HTTP 204 sin `access-control-allow-origin`**. | Proyecto Vercel `api-svc` (`prj_e9oYa3XSdruyzWvIAr2o2JoFvBvg`), `rootDirectory=api-svc`, framework `Fastify`, Node `24.x`. Último deploy prod al inicio de la verificación: `dpl_8pCFH8EHj8Nt5HEsxyjQBLjCDD8q`, SHA `32cc06464e98759b8579185ac6d6cc63b249d4c7`, creado `2026-12-15T01:50:11Z`. Nuevo deploy prod observado a las `2026-12-25T16:17:55Z`: `dpl_BduwbsxWWfZLqzYNRvPfNKDq6v15`, SHA `582c6d1fcc10413b8734a4ce19afe0458c1952ca`, `READY`. |
| `analysis-svc` (HTTP) | **no desplegado en producción**. `https://analysis-svc-ten.vercel.app/health` → HTTP 404 (`DEPLOYMENT_NOT_FOUND`). | Solo imagen Docker / `docker-compose.yml` local (puerto `3001`), Dockerfiles `Dockerfile.analysis` y `analysis-svc/Dockerfile`. Sin deployment en GitHub ni en Vercel. |
| `analysis-svc` (worker) | **no desplegado en producción**. | Solo `docker-compose.yml` local, servicio `analysis-worker` (misma imagen, `command: ["node", "--env-file-if-exists=.env", "dist/worker.js"]`). Scripts `dev:worker`/`start:worker` en `analysis-svc/package.json`. Sin deployment. |
| `payment-svc` | **no desplegado en producción**. `https://payment-svc-ten.vercel.app/health` → HTTP 404 (`DEPLOYMENT_NOT_FOUND`). | Solo Docker / `docker-compose.yml` local (puerto `3002`), `Dockerfile.payment` y `payment-svc/Dockerfile`. Sin deployment. |
| `notification-svc` | **no desplegado en producción**. `https://notification-svc-ten.vercel.app/health` → HTTP 404 (`DEPLOYMENT_NOT_FOUND`). | Solo Docker / `docker-compose.yml` local (puerto `3003`), `Dockerfile.notification` y `notification-svc/Dockerfile`. Sin deployment. |
| `admin-svc` | **no desplegado en producción**. `https://admin-svc-ten.vercel.app/health` → HTTP 404 (`DEPLOYMENT_NOT_FOUND`). | Solo Docker / `docker-compose.yml` local (puerto `3005`), `Dockerfile` y `admin-svc/Dockerfile`. Sin deployment. |
| Redis | **no desplegado en producción** (no hay Redis TCP accesible vía `REDIS_URL` para `analysis-svc`). `UPSTASH_REDIS_URL`/`UPSTASH_REDIS_TOKEN` existen solo en el proyecto Vercel `cobro-detector` para el rate-limit del frontend. | Solo `docker-compose.yml` local: servicio `redis` (`redis:7-alpine`, puerto `6379`, `redis-server --appendonly yes`). No hay `REDIS_URL` en ningún proyecto Vercel. |

---

## 2. Proyectos Vercel y dominios

Team: `evigueras-projects` (`team_3gzJ4UxCWaEXR762pQ0Cmdzp`).

```console
$ vercel project ls --scope evigueras-projects
Vercel CLI 65.14.0
> Projects found under evigueras-projects  [516ms]

  Project Name     Latest Production URL                                  Updated   Node Version   Status
  cobro-detector   https://cobro-detector-evigueras-projects.vercel.app   15s       24.x
  api-svc          https://api-svc-evigueras-projects.vercel.app          16s       24.x
  proyecto-eao     https://proyecto-eao.vercel.app                        190d       24.x
```

- Solo `cobro-detector` y `api-svc` pertenecen a este repositorio; `proyecto-eao` no pertenece a este repo.
- La columna “Latest Production URL” muestra el alias autogenerado (protegido por SSO, ver §4). La URL pública real del frontend es `https://project-qtyiz.vercel.app` y la de la API es `https://api-svc-ten.vercel.app`.

```console
$ vercel domains ls --scope evigueras-projects
Vercel CLI 65.14.0
> 0 Domains found under evigueras-projects [454ms]
```

```console
$ vercel api /v9/projects/cobro-detector/domains --scope evigueras-projects
{"domains":[{"name":"project-qtyiz.vercel.app","apexName":"vercel.app","projectId":"prj_fdK5ePHSjJddkoD1p88W1yFYifva","redirect":null,"gitBranch":null,"customEnvironmentId":null,"updatedAt":1777421110948,"createdAt":1777421110948,"verified":true}],"pagination":{"count":1,"next":null,"prev":1777421110948}}

$ vercel api /v9/projects/api-svc/domains --scope evigueras-projects
{"domains":[{"name":"api-svc-ten.vercel.app","apexName":"vercel.app","projectId":"prj_e9oYa3XSdruyzWvIAr2o2JoFvBvg","redirect":null,"gitBranch":null,"customEnvironmentId":null,"updatedAt":1782178808098,"createdAt":1782178808098,"verified":true}],"pagination":{"count":1,"next":null,"prev":1782178808098}}
```

Configuración de proyecto re-verificada vía `vercel api /v9/projects/<proyecto>`:

- `cobro-detector`: `id=prj_fdK5ePHSjJddkoD1p88W1yFYifva`, `rootDirectory=frontend`, `framework=nextjs`, `nodeVersion=24.x`, `buildCommand=npm run build`, `outputDirectory=.next`, `installCommand=npm install`; `ssoProtection={"deploymentType":"all_except_custom_domains"}`, `passwordProtection=null`, `trustedIps=null`.
- `api-svc`: `id=prj_e9oYa3XSdruyzWvIAr2o2JoFvBvg`, `rootDirectory=api-svc`, `framework=fastify`, `nodeVersion=24.x`; `ssoProtection={"deploymentType":"all_except_custom_domains"}`, `passwordProtection=null`, `trustedIps=null`.

```console
$ vercel project inspect cobro-detector --scope evigueras-projects
Vercel CLI 65.14.0
> Found Project evigueras-projects/cobro-detector [739ms]

  General

    ID				prj_fdK5ePHSjJddkoD1p88W1yFYifva
    Name			cobro-detector
    Owner			eviguera's projects
    Created At			28 April 2026 20:05:10 [241d ago]
    Root Directory		frontend
    Node.js Version		24.x

  Framework Settings

    Framework Preset		Next.js
    Build Command		npm run build
    Output Directory		.next
    Install Command		npm install

$ vercel project inspect api-svc --scope evigueras-projects
Vercel CLI 65.14.0
> Found Project evigueras-projects/api-svc [764ms]

  General

    ID				prj_e9oYa3XSdruyzWvIAr2o2JoFvBvg
    Name			api-svc
    Owner			eviguera's projects
    Created At			22 June 2026 21:40:08 [186d ago]
    Root Directory		api-svc
    Node.js Version		24.x

  Framework Settings

    Framework Preset		Fastify
    Build Command		None
    Output Directory		None
    Install Command		`yarn install`, `pnpm install`, `npm install`, or `bun install`
```

---

## 3. URLs y evidencia HTTP literal

### 3.1 Evidencia registrada por `devops-release` (2026-12-25T16:15:32Z, `curl -m 45`)

```text
GET https://project-qtyiz.vercel.app/ -> HTTP 200 time=0.360736s
  <title>CobroDetector · Detecta cobros injustificados de tu banco</title>
  <meta property="og:url" content="https://cobro-detector-hv0hlflqo-evigueras-projects.vercel.app"
GET https://project-qtyiz.vercel.app/login -> HTTP 200 time=0.270222s
GET https://project-qtyiz.vercel.app/dashboard -> HTTP 307 time=0.191287s redirect=https://project-qtyiz.vercel.app/login
GET https://project-qtyiz.vercel.app/precios -> HTTP 307 ... redirect=https://project-qtyiz.vercel.app/login
GET https://cobro-detector.vercel.app/ -> HTTP 404 time=0.192299s
  The deployment could not be found on Vercel.
  DEPLOYMENT_NOT_FOUND
GET https://cobro-detector-evigueras-projects.vercel.app/ -> HTTP 302 time=0.247936s
  location: https://vercel.com/sso-api?url=...
  Protected by Vercel Authentication
GET https://cobro-detector-git-main-evigueras-projects.vercel.app/ -> HTTP 302
  location: https://vercel.com/sso-api?...
GET https://project-qtyiz.vercel.app/api/storage/download-url -> HTTP 405
POST https://project-qtyiz.vercel.app/api/storage/download-url {} -> HTTP 401 {"error":"No autenticado"}
GET https://api-svc-ten.vercel.app/ -> HTTP 200 time=0.326436s
  {"service":"api-svc","version":"1.0.0","endpoints":["/health","/v1/verify","/v1/keys/:userId"]}
GET https://api-svc-ten.vercel.app/health -> HTTP 200 time=7.335125s
  {"status":"degraded","service":"api-svc","timestamp":"2026-12-25T16:15:41.964Z","checks":{"supabase":"degraded"}}
GET https://api-svc-evigueras-projects.vercel.app/health -> HTTP 302
  location: https://vercel.com/sso-api?...
POST https://api-svc-ten.vercel.app/v1/verify {"apiKey":"probe-invalid-key"} -> HTTP 401 {"authenticated":false}
POST https://api-svc-ten.vercel.app/v1/analyze {} -> HTTP 404 {"error":"Not Found","requestId":"..."}
POST https://api-svc-ten.vercel.app/v1/preferences -> HTTP 404
GET https://api-svc-ten.vercel.app/v1/metrics -> HTTP 404
GET https://api-svc-ten.vercel.app/v1/analyses|/v1/payments|/v1/admin|/v1/credits|/v1/checkout -> HTTP 404
GET https://payment-svc-ten.vercel.app/health -> HTTP 404 (DEPLOYMENT_NOT_FOUND)
GET https://notification-svc-ten.vercel.app/health -> HTTP 404 (DEPLOYMENT_NOT_FOUND)
GET https://admin-svc-ten.vercel.app/health -> HTTP 404 (DEPLOYMENT_NOT_FOUND)
GET https://analysis-svc-ten.vercel.app/health -> HTTP 404 (DEPLOYMENT_NOT_FOUND)
GET https://cobro-detector-hv0hlflqo-evigueras-projects.vercel.app/ -> HTTP/2 404 DEPLOYMENT_NOT_FOUND
```

### 3.2 Re-verificación literal (2026-12-25T16:17:40Z–16:20:20Z)

```console
$ date -u +%Y-%m-%dT%H:%M:%SZ
2026-12-25T16:17:40Z
```

```console
$ curl -sS -m 45 -o /tmp/pd_home.html -w 'HTTP %{http_code} time=%{time_total}s\n' https://project-qtyiz.vercel.app/
HTTP 200 time=0.335519s
$ grep -o '<title>[^<]*</title>' /tmp/pd_home.html
<title>CobroDetector · Detecta cobros injustificados de tu banco</title>
$ grep -o 'content="https://cobro-detector-hv0hlflqo-evigueras-projects.vercel.app"' /tmp/pd_home.html | head -1
content="https://cobro-detector-hv0hlflqo-evigueras-projects.vercel.app"
$ grep -o 'https://[a-z0-9-]*\.supabase\.co' /tmp/pd_home.html | sort -u | head
https://mcwqqcngfibhgluvixlu.supabase.co
```

```console
$ curl -sS -m 45 -o /dev/null -w 'HTTP %{http_code} time=%{time_total}s\n' https://project-qtyiz.vercel.app/login
HTTP 200 time=0.214019s
$ curl -sS -m 45 -o /dev/null -D - https://project-qtyiz.vercel.app/dashboard | grep -iE '^HTTP|^location'
HTTP/2 307
location: /login
$ curl -sS -m 45 -o /dev/null -D - https://project-qtyiz.vercel.app/precios | grep -iE '^HTTP|^location'
HTTP/2 307
location: /login
```

> El header `location` observado con `curl -D -` es relativo (`/login`), que el navegador resuelve a `https://project-qtyiz.vercel.app/login`; la medición previa con `redirect_url` mostró la URL absoluta.

```console
$ curl -sS -m 45 -w '\nHTTP %{http_code} time=%{time_total}s\n' https://cobro-detector.vercel.app/ | head -20
The deployment could not be found on Vercel.

DEPLOYMENT_NOT_FOUND

gru1::qcnrr-1798215460972-abd40b602185

HTTP 404 time=0.193115s
```

```console
$ curl -sS -m 45 -D - -o /tmp/pd_sso.html https://cobro-detector-evigueras-projects.vercel.app/ | grep -iE '^HTTP|^location'
HTTP/2 302
location: https://vercel.com/sso-api?url=https%3A%2F%2Fcobro-detector-evigueras-projects.vercel.app%2F&nonce=9d5a82a4e59c049482defeb4aaef3c25bd00d07e1cbd80df48e237d630fe47c8
$ head -c 300 /tmp/pd_sso.html
Protected by Vercel Authentication
To access this deployment with an authenticated Vercel CLI, run: vercel curl <deployment-url>
With an authorized Vercel MCP connection (https://mcp.vercel.com), call web_fetch_vercel_url with url set to the full deployment URL.
```

```console
$ curl -sS -m 45 -D - -o /dev/null https://cobro-detector-git-main-evigueras-projects.vercel.app/ | grep -iE '^HTTP|^location'
HTTP/2 302
location: https://vercel.com/sso-api?url=https%3A%2F%2Fcobro-detector-git-main-evigueras-projects.vercel.app%2F&nonce=53fba1120efaa21639b9114694c570af4f5d0dd58919822a789e8f0ea0be46a0
```

```console
$ curl -sS -m 45 -o /dev/null -w 'GET HTTP %{http_code}\n' https://project-qtyiz.vercel.app/api/storage/download-url
GET HTTP 405
$ curl -sS -m 45 -X POST -H 'content-type: application/json' -d '{}' -w '\nPOST HTTP %{http_code}\n' https://project-qtyiz.vercel.app/api/storage/download-url
{"error":"No autenticado"}
POST HTTP 401
```

```console
$ curl -sS -m 45 -w '\nHTTP %{http_code} time=%{time_total}s\n' https://api-svc-ten.vercel.app/
{"service":"api-svc","version":"1.0.0","endpoints":["/health","/v1/verify","/v1/keys/:userId"]}
HTTP 200 time=0.336338s
```

```console
$ for i in 1 2 3; do curl -sS -m 45 -w '\nHTTP %{http_code} time=%{time_total}s\n' https://api-svc-ten.vercel.app/health; done
{"status":"degraded","service":"api-svc","timestamp":"2026-12-25T16:17:48.426Z","checks":{"supabase":"degraded"}}
HTTP 200 time=7.336930s
{"status":"degraded","service":"api-svc","timestamp":"2026-12-25T16:17:55.815Z","checks":{"supabase":"degraded"}}
HTTP 200 time=7.325957s
{"status":"degraded","service":"api-svc","timestamp":"2026-12-25T16:18:03.177Z","checks":{"supabase":"degraded"}}
HTTP 200 time=7.346556s
```

```console
$ curl -sS -m 45 -X POST -H 'content-type: application/json' -d '{"apiKey":"probe-invalid-key"}' -w '\nHTTP %{http_code} time=%{time_total}s\n' https://api-svc-ten.vercel.app/v1/verify
{"authenticated":false}
HTTP 401 time=0.322063s
$ curl -sS -m 45 -D - -o /dev/null https://api-svc-evigueras-projects.vercel.app/health | grep -iE '^HTTP|^location'
HTTP/2 302
location: https://vercel.com/sso-api?url=https%3A%2F%2Fapi-svc-evigueras-projects.vercel.app%2Fhealth&nonce=9868d0319e7b69cb8fda94f28c88c047615fea8e0ddf4519de7212b584bd99bc
```

```console
$ for p in /v1/analyze /v1/preferences /v1/metrics /v1/analyses /v1/payments /v1/admin /v1/credits /v1/checkout; do printf 'POST %s -> ' "$p"; curl -sS -m 45 -X POST -H 'content-type: application/json' -d '{}' -o /dev/null -w 'HTTP %{http_code}\n' "https://api-svc-ten.vercel.app$p"; done
POST /v1/analyze -> HTTP 404
POST /v1/preferences -> HTTP 404
POST /v1/metrics -> HTTP 404
POST /v1/analyses -> HTTP 404
POST /v1/payments -> HTTP 404
POST /v1/admin -> HTTP 404
POST /v1/credits -> HTTP 404
POST /v1/checkout -> HTTP 404
$ for h in payment-svc-ten notification-svc-ten admin-svc-ten analysis-svc-ten; do printf '%s -> ' "$h"; curl -sS -m 45 -o /dev/null -w 'HTTP %{http_code}\n' "https://$h.vercel.app/health"; done
payment-svc-ten -> HTTP 404
notification-svc-ten -> HTTP 404
admin-svc-ten -> HTTP 404
analysis-svc-ten -> HTTP 404
$ curl -sS -m 45 -o /dev/null -w 'HTTP %{http_code}\n' https://cobro-detector-hv0hlflqo-evigueras-projects.vercel.app/
HTTP 404
```

### 3.3 Re-verificación posterior del 2026-12-25T16:23:10Z–16:23:36Z (cambio de estado de Supabase)

```console
$ date -u +%Y-%m-%dT%H:%M:%SZ
2026-12-25T16:23:10Z
$ bash scripts/prod-smoke.sh; echo "EXIT_CODE=$?"
PASS frontend_root http=200 time=0.349696s - HTTP 200 y body contiene CobroDetector
PASS frontend_login http=200 time=0.219659s - HTTP 200
PASS frontend_dashboard_redirect http=307 time=0.206279s - location=/login
PASS api_root http=200 time=0.359331s - HTTP 200 y body contiene "service":"api-svc"
PASS api_health http=200 time=0.460747s - HTTP 200 y status=ok
FAIL api_cors http=204 time=0.320748s - falta header access-control-allow-origin para Origin: https://project-qtyiz.vercel.app
PASS frontend_supabase_dns http=200 time=0.349696s - host=mcwqqcngfibhgluvixlu.supabase.co resuelve: 104.18.38.10 172.64.149.246

6 passed, 1 failed, 0 skipped
EXIT_CODE=1
```

```console
$ dig @8.8.8.8 mcwqqcngfibhgluvixlu.supabase.co +noall +comments +answer +authority
; <<>> DiG 9.10.6 <<>> @8.8.8.8 mcwqqcngfibhgluvixlu.supabase.co +noall +comments +answer +authority
; (1 server found)
;; global options: +cmd
;; Got answer:
;; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 64498
;; flags: qr rd ra; QUERY: 1, ANSWER: 2, AUTHORITY: 0, ADDITIONAL: 1

;; OPT PSEUDOSECTION:
; EDNS: version: 0, flags:; udp: 512
;; ANSWER SECTION:
mcwqqcngfibhgluvixlu.supabase.co. 300 IN A	104.18.38.10
mcwqqcngfibhgluvixlu.supabase.co. 300 IN A	172.64.149.246
```

```console
$ curl -sS -m 45 -w '\nHTTP %{http_code} time=%{time_total}s\n' https://api-svc-ten.vercel.app/health
{"status":"ok","service":"api-svc","timestamp":"2026-12-25T16:23:21.978Z","checks":{"supabase":"ok"}}
HTTP 200 time=0.429044s
```

```console
$ for u in https://mcwqqcngfibhgluvixlu.supabase.co/ https://mcwqqcngfibhgluvixlu.supabase.co/auth/v1/health https://mcwqqcngfibhgluvixlu.supabase.co/rest/v1/; do echo "== $u =="; curl -sS -m 20 -D - -o /tmp/supa_probe.out -w 'HTTP %{http_code} time=%{time_total}s\n' "$u" | grep -iE '^HTTP|server:|cf-|sb-|content-type'; head -c 300 /tmp/supa_probe.out; echo; done
== https://mcwqqcngfibhgluvixlu.supabase.co/ ==
HTTP/2 404
content-type: application/json
server: cloudflare
cf-ray: a6f930eafde8b9b5-SCL
HTTP 404 time=0.042708s
{"error":"requested path is invalid"}
== https://mcwqqcngfibhgluvixlu.supabase.co/auth/v1/health ==
HTTP/2 401
content-type: application/json;charset=UTF-8
x-content-type-options: nosniff
sb-error-code: UNAUTHORIZED_MISSING_API_KEY
sb-gateway-version: 1
sb-project-ref: mcwqqcngfibhgluvixlu
sb-request-id: 01a2ae03-cf1f-71ee-9cce-7a6743b9af12
server: cloudflare
cf-ray: a6f930eb5dc1b536-SCL
HTTP 401 time=0.186347s
{"message":"No API key found in request","hint":"No `apikey` request header or url param was found."}
== https://mcwqqcngfibhgluvixlu.supabase.co/rest/v1/ ==
HTTP/2 401
content-type: application/json;charset=UTF-8
x-content-type-options: nosniff
sb-error-code: UNAUTHORIZED_MISSING_API_KEY
sb-gateway-version: 1
sb-project-ref: mcwqqcngfibhgluvixlu
sb-request-id: 01a2ae03-cfef-7ad3-8c1e-61c755a22103
server: cloudflare
cf-ray: a6f930eca9123d5e-SCL
HTTP 401 time=0.037160s
{"message":"No API key found in request","hint":"No `apikey` request header or url param was found."}
```

```console
$ date -u +%Y-%m-%dT%H:%M:%SZ
2026-12-25T16:23:34Z
$ curl -sS -m 45 -X OPTIONS -D - -o /dev/null -H 'Origin: https://project-qtyiz.vercel.app' -H 'Access-Control-Request-Method: GET' -H 'Access-Control-Request-Headers: authorization,content-type' -w 'HTTP %{http_code} time=%{time_total}s\n' https://api-svc-ten.vercel.app/v1/keys/probe | grep -iE '^HTTP|access-control-allow-origin|vary'
HTTP/2 204
vary: Origin
HTTP 204 time=0.314023s
```

---

## 4. Causa del 404 en `cobro-detector.vercel.app` y del SSO en alias

### 404 en `cobro-detector.vercel.app`

- `cobro-detector.vercel.app` **no está asignado** al proyecto. El único dominio del proyecto `cobro-detector` es `project-qtyiz.vercel.app` (`GET /v9/projects/cobro-detector/domains`, §2) y el team `evigueras-projects` tiene **0 dominios custom** (`vercel domains ls`), por lo que Vercel no tiene alias para ese host y responde `404 DEPLOYMENT_NOT_FOUND`.
- El proyecto tampoco recibe automáticamente `cobro-detector.vercel.app`; su dominio autogenerado de proyecto es `project-qtyiz.vercel.app`.
- Tampoco existe el deployment referenciado por el `og:url` del frontend: `https://cobro-detector-hv0hlflqo-evigueras-projects.vercel.app/` → `HTTP 404`.

### SSO (302 a `vercel.com/sso-api`) en alias autogenerados

- Ambos proyectos tienen `ssoProtection = {"deploymentType":"all_except_custom_domains"}`. Esto protege todos los alias autogenerados y URLs de deployment salvo dominios custom.
- Alias autogenerados afectados (verificados):
  - `cobro-detector-evigueras-projects.vercel.app` → `HTTP 302` a `https://vercel.com/sso-api?...` (`Protected by Vercel Authentication`).
  - `cobro-detector-git-main-evigueras-projects.vercel.app` → `HTTP 302` a `https://vercel.com/sso-api?...`.
  - `api-svc-evigueras-projects.vercel.app` → `HTTP 302` a `https://vercel.com/sso-api?...`.
- Como el team no tiene dominios custom, no hay ningún host exento de SSO. Los dominios autogenerados de proyecto `project-qtyiz.vercel.app` y `api-svc-ten.vercel.app` sí responden públicos con 200.

### Recomendación exacta

1. Para un dominio propio (p. ej. `cobrodetector.cl`), agregarlo al proyecto con `vercel domains add cobrodetector.cl cobro-detector --scope evigueras-projects` y configurar los DNS que indique Vercel. Bajo `all_except_custom_domains`, un dominio custom queda **exento** de Vercel Authentication.
2. Mientras no exista dominio custom, usar `https://project-qtyiz.vercel.app` (frontend) y `https://api-svc-ten.vercel.app` (api-svc) como URLs públicas, y **no** usar `cobro-detector.vercel.app` (no asignado).
3. Actualizar `NEXT_PUBLIC_APP_URL` del proyecto `cobro-detector` al host público vigente (hoy apunta al deployment muerto `cobro-detector-hv0hlflqo-...`, 404).

---

## 5. Supabase: roto a las 16:06–16:20Z, resuelto a las 16:23Z

- El bundle servido por `https://project-qtyiz.vercel.app` (header CSP `connect-src` y chunks JS) referencia `https://mcwqqcngfibhgluvixlu.supabase.co` (verificado con `grep -o 'https://[a-z0-9-]*\.supabase\.co'` en §3.2 y §3.3).
- A las 16:06–16:20Z el DNS no resolvía (**NXDOMAIN**):

```console
$ dig @8.8.8.8 mcwqqcngfibhgluvixlu.supabase.co +noall +comments +authority
; <<>> DiG 9.10.6 <<>> @8.8.8.8 mcwqqcngfibhgluvixlu.supabase.co +noall +comments +authority
; (1 server found)
;; global options: +cmd
;; Got answer:
;; ->>HEADER<<- opcode: QUERY, status: NXDOMAIN, id: 58676
;; flags: qr rd ra; QUERY: 1, ANSWER: 0, AUTHORITY: 1, ADDITIONAL: 1

;; OPT PSEUDOSECTION:
; EDNS: version: 0, flags:; udp: 512
;; AUTHORITY SECTION:
supabase.co.		30	IN	SOA	christina.ns.cloudflare.com. dns.cloudflare.com. 2423701188 10000 2400 604800 30
```

```console
$ curl -sS -m 30 'https://cloudflare-dns.com/dns-query?name=mcwqqcngfibhgluvixlu.supabase.co&type=A' -H 'accept: application/dns-json' -w '\nHTTP %{http_code}\n'
{"Status":3,"TC":false,"RD":true,"RA":true,"AD":false,"CD":false,"Question":[{"name":"mcwqqcngfibhgluvixlu.supabase.co","type":1}],"Authority":[{"name":"supabase.co","type":6,"TTL":30,"data":"christina.ns.cloudflare.com. dns.cloudflare.com. 2423701188 10000 2400 604800 30"}]}
HTTP 200
```

(`Status: 3` = NXDOMAIN.)

- **Impacto observado a las 16:06–16:20Z:** el login, registro, recuperación de contraseña y Storage del frontend público no podían funcionar porque el host de Supabase que usa el bundle no existía en DNS.
- **`api-svc` a las 16:06–16:20Z:** `GET /health` respondía `HTTP 200` con `{"status":"degraded","service":"api-svc","timestamp":"...","checks":{"supabase":"degraded"}}` (~7.3 s). En el código, `api-svc/src/infrastructure/supabase-client.ts` exige `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` (o `SUPABASE_SECRET_KEY`); `api-svc/src/routes/health.ts` (líneas 14–20) hace `supabase.from('api_keys').select('id').limit(1)` y marca `checks.supabase = 'degraded'` si hay error. `POST /v1/verify` devuelve `HTTP 401 {"authenticated":false}`; en `api-svc/src/infrastructure/supabase-api-key-repository.ts` línea 13 (`verifyKey`), `if (error || !data) return { valid: false, key_id: null, user_id: null, permissions: null, rate_limit: 0 }` ante error de Supabase. No se desencriptaron variables de entorno; la conclusión se basa en la respuesta HTTP observada y el código citado.
- **Actualización 2026-12-25T16:23:10Z–16:23:36Z:** `mcwqqcngfibhgluvixlu.supabase.co` ya resuelve (`NOERROR`, A `104.18.38.10` y `172.64.149.246`) y responde como gateway de Supabase (`sb-project-ref: mcwqqcngfibhgluvixlu`, HTTP 401 `UNAUTHORIZED_MISSING_API_KEY` en `/auth/v1/health` y `/rest/v1/`). `GET https://api-svc-ten.vercel.app/health` devuelve ahora `{"status":"ok","service":"api-svc","timestamp":"2026-12-25T16:23:21.978Z","checks":{"supabase":"ok"}}` en `0.429044s` (y dos veces más a las 16:23:35–16:23:36Z, `0.49s` y `0.46s`). Ver salidas literales en §3.3. No se observaron cambios en las env vars de los proyectos Vercel (`vercel env ls` sigue mostrando las mismas 38 y 2 filas) ni nuevos deploys después de `16:17:55Z`; no se verificó el motivo del cambio ni se probó login/registro/recuperación/Storage de extremo a extremo. `POST /v1/verify` con clave inválida sigue devolviendo `HTTP 401 {"authenticated":false}` (lo esperado para una clave inválida).

---

## 6. CORS

- Código: `api-svc/src/index.ts` líneas 68–79:

```ts
const defaultOrigins = ['http://localhost:3000', 'http://127.0.0.1:3000']
const allowedOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)
const origins = allowedOrigins.length > 0 ? allowedOrigins : defaultOrigins

await app.register(cors, {
  origin: origins,
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
})
```

- El proyecto Vercel `api-svc` solo tiene `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` (§8): **`CORS_ORIGINS` no está definido**, por lo que aplica el default `http://localhost:3000` y `http://127.0.0.1:3000`.
- Evidencia del preflight (`2026-12-25T16:18:10Z`):

```console
$ curl -sS -m 45 -X OPTIONS -D - -o /dev/null -H 'Origin: https://project-qtyiz.vercel.app' -H 'Access-Control-Request-Method: GET' -H 'Access-Control-Request-Headers: authorization,content-type' -w 'HTTP %{http_code} time=%{time_total}s\n' https://api-svc-ten.vercel.app/v1/keys/test
HTTP/2 204
access-control-allow-headers: Content-Type, Authorization, X-Request-Id
access-control-allow-methods: GET, POST, OPTIONS
cache-control: no-store
date: Fri, 25 Dec 2026 16:18:10 GMT
referrer-policy: no-referrer
server: Vercel
strict-transport-security: max-age=31536000; includeSubDomains
vary: Origin
x-content-type-options: nosniff
x-frame-options: DENY
x-request-id: b334f53f-7563-4048-a15d-1ad0a4e8b04c
x-vercel-cache: MISS
x-vercel-id: gru1::iad1::7s8nv-1798215489957-c5375f1ffd34

HTTP 204 time=0.388285s
```

```console
$ curl -sS -m 45 -X OPTIONS -D - -o /dev/null -H 'Origin: http://localhost:3000' -H 'Access-Control-Request-Method: GET' -H 'Access-Control-Request-Headers: authorization,content-type' -w 'HTTP %{http_code} time=%{time_total}s\n' https://api-svc-ten.vercel.app/v1/keys/test
HTTP/2 204
access-control-allow-headers: Content-Type, Authorization, X-Request-Id
access-control-allow-methods: GET, POST, OPTIONS
access-control-allow-origin: http://localhost:3000
cache-control: no-store
date: Fri, 25 Dec 2026 16:18:10 GMT
referrer-policy: no-referrer
server: Vercel
strict-transport-security: max-age=31536000; includeSubDomains
vary: Origin
x-content-type-options: nosniff
x-frame-options: DENY
x-request-id: b5833c5d-f987-476c-9a4a-42b32878bf96
x-vercel-cache: MISS
x-vercel-id: gru1::iad1::7s8nv-1798215490310-1b18147a7bec

HTTP 204 time=0.313483s
```

- **Conclusión:** `CORS_ORIGINS` no contiene el origen público del frontend; el navegador bloqueará las llamadas desde `https://project-qtyiz.vercel.app` hacia `https://api-svc-ten.vercel.app` (el preflight no devuelve `access-control-allow-origin` para ese `Origin`). `CORS_ORIGINS` debe incluir el origen público exacto (p. ej. `https://project-qtyiz.vercel.app` o, cuando exista, `https://cobrodetector.cl`), separado por comas si hay varios.

---

## 7. Cómo despliega cada pieza

### Vercel (Git integration)

- **Frontend (`cobro-detector`)**: proyecto Vercel conectado a GitHub `eviguera/cobro-detector`, Root Directory `frontend`, Framework Preset `Next.js`, Node `24.x`, Build `npm run build`, Output `.next`, Install `npm install`. El último deploy de producción al inicio de la verificación fue `dpl_36BhswoXC36ZfJzG4kiCLZDNNxxK` (`https://cobro-detector-5aviuob4u-evigueras-projects.vercel.app`), SHA `32cc06464e98759b8579185ac6d6cc63b249d4c7`, creado `2026-12-15T01:50:39Z` (GitHub deployment `Production – cobro-detector` id `8554592929`, `success`, `environment_url=https://cobro-detector-5aviuob4u-evigueras-projects.vercel.app`). Durante la re-verificación se creó y quedó `READY` el deploy `dpl_Aepv6i4V1qZSVPXA76YhJHPw5meN` (`https://cobro-detector-a6ewp6cuh-evigueras-projects.vercel.app`), SHA `582c6d1fcc10413b8734a4ce19afe0458c1952ca`, creado `2026-12-25T16:17:55Z` (ready `16:18:49Z`; GitHub deployment `Production – cobro-detector` id `8846453039`, `2026-12-25T16:18:50Z`). Alias de producción de ambos: `project-qtyiz.vercel.app`, `cobro-detector-evigueras-projects.vercel.app`, `cobro-detector-git-main-evigueras-projects.vercel.app`.
  - Build logs: Next.js `16.5.1` (Turbopack), `npm install`, `npm run build`; warning literal en ambos deploys (2026-12-15 y 2026-12-25): `[next.config] @sentry/nextjs no disponible; Sentry queda deshabilitado. withSentryConfig is not a function`.
- **`api-svc`**: proyecto Vercel conectado a GitHub, Root Directory `api-svc`, Framework Preset `Fastify`, Node `24.x`. Último deploy al inicio: `dpl_8pCFH8EHj8Nt5HEsxyjQBLjCDD8q` (`https://api-80ntii3ln-evigueras-projects.vercel.app`), SHA `32cc06464e98759b8579185ac6d6cc63b249d4c7`, creado `2026-12-15T01:50:11Z` (GitHub deployment `Production – api-svc` id `8554591803`, `success`, `environment_url=https://api-80ntii3ln-evigueras-projects.vercel.app`). Nuevo deploy observado: `dpl_BduwbsxWWfZLqzYNRvPfNKDq6v15` (`https://api-p7gllby95-evigueras-projects.vercel.app`), SHA `582c6d1fcc10413b8734a4ce19afe0458c1952ca`, creado `2026-12-25T16:17:55Z`, ready `16:18:22Z` (GitHub deployment `Production – api-svc` id `8846446695`, `2026-12-25T16:18:22Z`). Alias: `api-svc-ten.vercel.app`, `api-svc-evigueras-projects.vercel.app`, `api-svc-git-main-evigueras-projects.vercel.app`.
- No hay `vercel.json` por servicio adicional: la config de proyecto está en Vercel; `frontend/vercel.json` define `env.NEXT_PUBLIC_API_URL = "https://api-svc-ten.vercel.app"`. El `vercel.json` de la raíz solo tiene `buildCommand`, `installCommand` y `outputDirectory` (Root Directory efectivo es `frontend` en el proyecto Vercel).

### Docker / Compose (resto de piezas)

Dockerfiles reales:
- Raíz: `Dockerfile` (admin-svc, puerto 3005), `Dockerfile.api` (api-svc, 3004), `Dockerfile.analysis` (analysis-svc, 3001), `Dockerfile.payment` (payment-svc, 3002), `Dockerfile.notification` (notification-svc, 3003).
- Por servicio: `admin-svc/Dockerfile`, `analysis-svc/Dockerfile`, `api-svc/Dockerfile`, `notification-svc/Dockerfile`, `payment-svc/Dockerfile` (los cinco usan `node:22-alpine`, build `npm run build`, `CMD ["node", "dist/index.js"]`).

`docker-compose.yml` (raíz, entorno local) define:
- `redis`: `redis:7-alpine`, puerto `6379:6379`, `command: ["redis-server", "--appendonly", "yes"]`, volumen `redis_data`.
- `api-svc`: `build: ./api-svc`, puerto `3004:3004`.
- `analysis-svc`: `build: ./analysis-svc`, puerto `3001:3001`.
- `analysis-worker`: `build: ./analysis-svc`, `command: ["node", "--env-file-if-exists=.env", "dist/worker.js"]` (misma imagen, proceso aparte).
- `payment-svc`: `build: ./payment-svc`, puerto `3002:3002`.
- `notification-svc`: `build: ./notification-svc`, puerto `3003:3003`.
- `admin-svc`: `build: ./admin-svc`, puerto `3005:3005`.

### CI/CD

- Único workflow: `.github/workflows/ci.yml`. Jobs: `test-microservices` (matriz `api-svc, analysis-svc, payment-svc, notification-svc, admin-svc`), `test-frontend`, `lint`, `test-e2e` (Playwright), `docker-build-check`.
- `docker-build-check` solo valida `docker build --target builder -t "cobrodetector/${svc}:check" -f "${svc}/Dockerfile" "${svc}"` para los 5 servicios; **no hace push de imágenes**.
- No hay job de deploy ni llamadas a Vercel en `ci.yml` (`grep -niE 'deploy|vercel' .github/workflows/ci.yml` solo encuentra la sección de Dockerfiles). El deploy de `cobro-detector` y `api-svc` lo hace la integración Git de Vercel al pushear a `main`.
- GitHub deployments existentes (`gh api repos/eviguera/cobro-detector/deployments --paginate`): solo environments `Production – cobro-detector`, `Production – api-svc`, `Preview – cobro-detector`, `Preview – api-svc` (y los legacy `Production`/`Preview`). No hay deployments de `analysis-svc`, `payment-svc`, `notification-svc`, `admin-svc` ni de un worker.

---

## 8. Variables de entorno por pieza (solo nombres y targets, nunca valores)

No se desencriptaron ni se copiaron valores. La verificación se hizo con `vercel env ls --scope evigueras-projects --project <proyecto>`, que muestra nombres, tipo y entornos (omite/oculta los valores).

### Proyecto Vercel `cobro-detector` — 38 filas

| Variable | Target(s) |
|---|---|
| `ADMIN_SERVICE_URL` | Preview, Production |
| `GOOGLE_GEMINI_API_KEY` | Preview, Production |
| `GROQ_API_KEY` | Production |
| `MERCADOPAGO_ACCESS_TOKEN` | Production |
| `MERCADOPAGO_WEBHOOK_SECRET` | Preview, Production |
| `NEXT_PUBLIC_APP_URL` | Production |
| `NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY` | Production |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Preview |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Production |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Production |
| `NEXT_PUBLIC_SUPABASE_URL` | Preview |
| `NEXT_PUBLIC_SUPABASE_URL` | Production |
| `POSTGRES_DATABASE` | Production |
| `POSTGRES_HOST` | Production |
| `POSTGRES_PASSWORD` | Development |
| `POSTGRES_PASSWORD` | Production, Preview |
| `POSTGRES_PRISMA_URL` | Development |
| `POSTGRES_PRISMA_URL` | Production, Preview |
| `POSTGRES_URL` | Development |
| `POSTGRES_URL` | Production, Preview |
| `POSTGRES_URL_NON_POOLING` | Development |
| `POSTGRES_URL_NON_POOLING` | Production, Preview |
| `POSTGRES_USER` | Production |
| `SENTRY_AUTH_TOKEN` | Production |
| `SENTRY_DS` | Development |
| `SENTRY_DSN` | Development |
| `SENTRY_DSN` | Preview |
| `SENTRY_DSN` | Production |
| `SENTRY_ORG` | Production |
| `SENTRY_PROJECT` | Production |
| `SUPABASE_ANON_KEY` | Production |
| `SUPABASE_JWT_SECRET` | Production |
| `SUPABASE_PUBLISHABLE_KEY` | Production |
| `SUPABASE_SECRET_KEY` | Production |
| `SUPABASE_SERVICE_ROLE_KEY` | Production |
| `SUPABASE_URL` | Production |
| `UPSTASH_REDIS_TOKEN` | Preview, Production |
| `UPSTASH_REDIS_URL` | Preview, Production |

**No existen** en el proyecto `cobro-detector` (verificado): `NEXT_PUBLIC_API_URL` (la aporta `frontend/vercel.json`), `NEXT_PUBLIC_ANALYSIS_SVC_URL`, `NEXT_PUBLIC_PAYMENT_SVC_URL`, `NEXT_PUBLIC_ADMIN_SVC_URL`, `NEXT_PUBLIC_AUTH_SVC_URL`, `NEXT_PUBLIC_STORAGE_DRIVER`, `ANALYSIS_KEY_ENCRYPTION_KEY`, `RESEND_API_KEY`.

### Proyecto Vercel `api-svc` — 2 filas

| Variable | Target(s) |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Preview, Production |
| `SUPABASE_URL` | Preview, Production |

**No existen** en `api-svc`: `CORS_ORIGINS`, `SENTRY_DSN`, `REDIS_URL`, `NEXT_PUBLIC_*`, etc.

### Nombres referenciados por `docker-compose.yml` y `.env.example`

Solo nombres (los valores locales no se leen ni se reproducen):
- Supabase: `SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `DOCKER_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_ANON_KEY`, `SUPABASE_JWT_SECRET`, `JWT_SECRET`.
- Runtime común: `NODE_ENV`, `LOG_LEVEL`, `SENTRY_DSN`, `PORT`.
- `api-svc`: `CORS_ORIGINS`.
- `analysis-svc` y `analysis-worker`: `CORS_ORIGINS` (solo HTTP), `GROQ_API_KEY`, `REDIS_URL`, `STORAGE_DRIVER`, `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `AWS_REGION`, `ANALYSIS_KEY_ENCRYPTION_KEY`, `QUEUE_MAX_ATTEMPTS`, `QUEUE_STALE_SECONDS`, `QUEUE_REAP_INTERVAL_SECONDS`, `QUEUE_POLL_INTERVAL_MS`, `QUEUE_HARD_SHUTDOWN_SECONDS`.
- `payment-svc`: `CORS_ORIGINS`, `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET`, `NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY`, `PAYMENT_SERVICE_URL`, `PAYMENT_SVC_PUBLIC_URL`, `NEXT_PUBLIC_APP_URL`.
- `notification-svc`: `CORS_ORIGINS`, `RESEND_API_KEY`, `FROM_EMAIL`, `CRON_SECRET`, `NEXT_PUBLIC_APP_URL`.
- `admin-svc`: `CORS_ORIGINS`.
- `.env.example` raíz documenta además: `UPSTASH_REDIS_URL`, `UPSTASH_REDIS_TOKEN`, `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN`, `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST`, `NEXT_PUBLIC_POSTHOG_SESSION_REPLAY`, `NEXT_PUBLIC_APP_URL`, `LOG_LEVEL`, `E2E_URL`, `TEST_EMAIL`, `TEST_PASSWORD`, `NEXT_PUBLIC_ANALYSIS_SVC_URL`, `NEXT_PUBLIC_PAYMENT_SVC_URL`, `NEXT_PUBLIC_AUTH_API_URL`, `NEXT_PUBLIC_ADMIN_SVC_URL`, `ANALYSIS_SERVICE_URL`, `PAYMENT_SERVICE_URL`, `NOTIFICATION_SERVICE_URL`, `ADMIN_SERVICE_URL`, `PAYMENT_SVC_PUBLIC_URL`, `NEXT_PUBLIC_STORAGE_DRIVER`, `STORAGE_DRIVER`, `NEXT_PUBLIC_STORAGE_URL_TTL_SECONDS`, `ANALYSIS_KEY_ENCRYPTION_KEY`, `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `NEXT_PUBLIC_S3_ENDPOINT`, `S3_AUTO_CREATE_BUCKET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `AWS_REGION`.
- **Discrepancia detectada:** `.env.example` y `frontend/.env.example` documentan `NEXT_PUBLIC_AUTH_API_URL`, pero `frontend/src/infrastructure/http/client.ts` línea 5 lee `NEXT_PUBLIC_AUTH_SVC_URL` (`const AUTH_SVC = process.env.NEXT_PUBLIC_AUTH_SVC_URL ?? API_GATEWAY`). En Vercel ninguna de las dos está definida, por lo que `AUTH_SVC` cae a `API_GATEWAY`.
- URLs de servicios en `frontend/src/infrastructure/http/client.ts` líneas 1–5:

```ts
const API_GATEWAY = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3004'
const ANALYSIS_SVC = process.env.NEXT_PUBLIC_ANALYSIS_SVC_URL ?? API_GATEWAY
const PAYMENT_SVC = process.env.NEXT_PUBLIC_PAYMENT_SVC_URL ?? API_GATEWAY
const ADMIN_SVC = process.env.NEXT_PUBLIC_ADMIN_SVC_URL ?? API_GATEWAY
const AUTH_SVC = process.env.NEXT_PUBLIC_AUTH_SVC_URL ?? API_GATEWAY
```

Como `frontend/vercel.json` define `NEXT_PUBLIC_API_URL="https://api-svc-ten.vercel.app"` y las otras 4 URLs no están en Vercel, todas (`analysis`, `payment`, `admin`, `auth`) apuntan a `api-svc-ten.vercel.app`, que solo expone `/`, `/health`, `POST /v1/verify` y `GET /v1/keys/:userId`; los demás endpoints devuelven 404 (§3).

---

## 9. Redis

- **Frontend / Vercel `cobro-detector`:** tiene `UPSTASH_REDIS_URL` y `UPSTASH_REDIS_TOKEN` en preview y production. Se usan solo en `frontend/src/lib/rate-limit.ts` con `@upstash/redis` y `@upstash/ratelimit`:
  - sliding window `10` requests / `10 s` (default),
  - `3` / `60 s` (`getStrictRateLimit`),
  - `5` / `60 s` (`getAuthRateLimit`),
  - fallback en memoria si faltan las variables.
  - `checkStrictRateLimit` y `checkAuthRateLimit` no tienen call sites fuera de sus definiciones en `frontend/src/lib/rate-limit.ts`:

```console
$ grep -rn "checkStrictRateLimit\|checkAuthRateLimit" frontend/src --include='*.ts' --include='*.tsx'
frontend/src/lib/rate-limit.ts:108:export async function checkStrictRateLimit(ip: string, keyPrefix = 'strict'): Promise<RateLimitResult> {
frontend/src/lib/rate-limit.ts:129:export async function checkAuthRateLimit(ip: string): Promise<RateLimitResult> {
```

- **`analysis-svc` / worker:** usa `ioredis` en `analysis-svc/src/infrastructure/queue-connection.ts` línea 4:

```ts
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379'
```

  El worker es `dist/worker.js` (`analysis-svc/package.json`: scripts `start` = `node --env-file-if-exists=.env dist/index.js`, `start:worker` = `node --env-file-if-exists=.env dist/worker.js`, `build` = `tsc`).
- **Estado actual:** no hay `REDIS_URL` configurado en ningún proyecto Vercel; `analysis-svc` y el worker no están desplegados; Upstash del frontend (API REST con URL+token) **no sirve** para `analysis-svc`, que espera una URL TCP de Redis con `ioredis`.
- **Qué falta:** provisionar un Redis TCP accesible por la plataforma donde se despliegue `analysis-svc`/worker (o un host persistente para el contenedor) y definir `REDIS_URL` en esa pieza; el `docker-compose.yml` local ya provee `redis:7-alpine` en `6379` con `REDIS_URL: ${REDIS_URL:-redis://redis:6379}`.

---

## 10. Monitoreo (Sentry / Web Analytics / health semantics)

- **Sentry frontend:** el proyecto `cobro-detector` tiene `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_DSN` (Development/Preview/Production), pero el build log de producción dice literalmente:

```text
[next.config] @sentry/nextjs no disponible; Sentry queda deshabilitado. withSentryConfig is not a function
```

  En `frontend/next.config.js` (líneas 187–213), Sentry se envuelve solo si `SENTRY_DSN || NEXT_PUBLIC_SENTRY_DSN` y `require('@sentry/nextjs')` lanza; el `catch` registra ese warning. El build de los deploys de producción `32cc064` y `582c6d1` mostró el mismo warning.
- **Sentry `api-svc`:** `api-svc/src/index.ts` líneas 46–54 inicializan Sentry solo `if (process.env.SENTRY_DSN)`. El proyecto `api-svc` no tiene `SENTRY_DSN` (solo 2 env vars, §8), por lo que no hay monitoreo de errores. `@sentry/node` sí está en dependencias (`api-svc/package.json`).
- **Vercel Web Analytics:** no habilitado. `vercel api /v9/projects/cobro-detector` devuelve `webAnalytics: {"id": "q9FqK05KqkDoHaTSsScyS8ppc"}` sin `enabledAt` (la medición previa de devops-release registró `enabledAt: null`). No hay analítica web activa que sirva de monitoreo.
- **Semántica de `/health` de `api-svc`:** `api-svc/src/routes/health.ts`:
  - Si `supabase.from('api_keys').select('id').limit(1)` devuelve error → `checks.supabase = 'degraded'` y `overall = 'degraded'`.
  - Si lanza excepción → `checks.supabase = 'down'` y `overall = 'down'`.
  - Línea 23: `const statusCode = overall === 'down' ? 503 : 200`. Por lo tanto **`/health` devuelve HTTP 200 incluso cuando `status` es `degraded`**; solo devuelve 503 si `overall === 'down'`. A las 16:15–16:20Z respondió `HTTP 200` con `status":"degraded"`, `checks":{"supabase":"degraded"}` tras ~7.3 s; a las 16:23:21Z responde `HTTP 200` con `status":"ok"`, `checks":{"supabase":"ok"}` en ~0.43 s (el código de estado es 200 en ambos casos).

---

## 11. Recomendaciones concretas priorizadas

### P0 — Bloqueantes de producción

1. **Supabase (P0 — recuperado externamente a las 16:23Z; confirmar):** a las 16:06–16:20Z el bundle de `cobro-detector` referenciaba `https://mcwqqcngfibhgluvixlu.supabase.co` (NXDOMAIN) y `api-svc` quedaba `degraded`. A las 16:23:10–16:23:36Z el host ya resuelve y `GET https://api-svc-ten.vercel.app/health` devuelve `status: "ok"` y `checks.supabase: "ok"` sin cambios visibles en las env vars de Vercel ni deploys nuevos. Verificar que el proyecto Supabase `mcwqqcngfibhgluvixlu` es el correcto, que las credenciales de `cobro-detector` y `api-svc` apuntan a él, y probar login/registro/recuperación/Storage. Comandos de verificación:
   - `GET https://api-svc-ten.vercel.app/health` → `status: "ok"` y `checks.supabase: "ok"`.
   - `dig +short <host-supabase-del-bundle>` con al menos una IP.
   - `GET https://project-qtyiz.vercel.app/login` y flujo de registro/recuperación.
2. **Definir `CORS_ORIGINS` en el proyecto Vercel `api-svc`** con el origen público exacto del frontend (p. ej. `https://project-qtyiz.vercel.app`, o el dominio custom cuando exista; separados por coma si hay varios). Verificar con el preflight `OPTIONS /v1/keys/probe` que devuelva `access-control-allow-origin: <origen>`. Sin esto el navegador bloquea todas las llamadas del frontend a la API. **Sigue fallando a las 16:23:34Z.**
3. **Corregir `/health` `degraded`:** al 16:23:21Z ya devuelve `status=ok` junto con el punto 1; confirmar estabilidad y que no vuelva a `degraded`.

### P0/P1 — Servicios faltantes

4. **Decidir si se despliegan los 4 servicios HTTP (`analysis-svc`, `payment-svc`, `notification-svc`, `admin-svc`) + worker + Redis.** El repo solo tiene deploy automatizado de `cobro-detector` y `api-svc`; no hay deployments ni job CI de deploy para el resto. Si no se despliegan, **advertir que análisis, pagos y admin están rotos** (el frontend los enruta a `api-svc-ten.vercel.app` y responde 404): hay que deshabilitar/ocultar esas rutas o desplegarlas.
   - Si se despliegan: Vercel por servicio HTTP (con `CORS_ORIGINS` y envs propias), un host de contenedores o proceso persistente para `analysis-worker`, y un Redis TCP accesible mediante `REDIS_URL` (no el Upstash REST del frontend).
   - Configurar en `cobro-detector`: `NEXT_PUBLIC_ANALYSIS_SVC_URL`, `NEXT_PUBLIC_PAYMENT_SVC_URL`, `NEXT_PUBLIC_ADMIN_SVC_URL`, `NEXT_PUBLIC_AUTH_SVC_URL` apuntando a cada servicio desplegado (o poner un proxy/gateway delante de `api-svc` que enrute por path). Ojo: `frontend/src/lib/mercadopago.ts` línea 44 usa `NEXT_PUBLIC_PAYMENT_SVC_URL` para construir `notification_url` del webhook de MercadoPago.

### P1 — URLs y dominios

5. **Usar las URLs públicas reales actuales:** `https://project-qtyiz.vercel.app` (frontend) y `https://api-svc-ten.vercel.app` (API). Agregar un dominio custom (p. ej. `cobrodetector.cl`) al proyecto `cobro-detector`; bajo `ssoProtection.deploymentType = "all_except_custom_domains"` el dominio custom queda exento de SSO. **No usar `cobro-detector.vercel.app`** (no asignado, 404).
6. **Actualizar `NEXT_PUBLIC_APP_URL`** del proyecto `cobro-detector`: hoy apunta al deployment muerto `https://cobro-detector-hv0hlflqo-evigueras-projects.vercel.app` (se ve en `og:url` y responde 404). Debe ser el dominio público vigente (p. ej. `https://project-qtyiz.vercel.app` o el dominio custom).

### P1 — Monitoreo y health

7. **Corregir Sentry frontend** (warning `@sentry/nextjs no disponible; ... withSentryConfig is not a function`) y **definir `SENTRY_DSN` en `api-svc`** para activar `Sentry.init` en `api-svc/src/index.ts` (líneas 48–54).
8. **Evaluar que `/health` devuelva 503 cuando `degraded`** (hoy `api-svc/src/routes/health.ts` línea 23 solo devuelve 503 cuando `overall === 'down'`), coordinado con `pagos-plataforma` por el impacto en checks/monitoreo existentes.
9. **Monitoreo continuo con `scripts/prod-smoke.sh`** desde cron/automatización de CTO: sale con código 1 si algún check falla y reporta PASS/FAIL/SKIP por pieza.

### 11.1 Plan de remediación: qué hay hoy y qué falta para dejar producción operativa

**Activos hoy (verificado):**
- **Frontend:** `https://project-qtyiz.vercel.app` — proyecto Vercel `cobro-detector` (`prj_fdK5ePHSjJddkoD1p88W1yFYifva`, Root Directory `frontend`).
- **API:** `https://api-svc-ten.vercel.app` — proyecto Vercel `api-svc` (`prj_e9oYa3XSdruyzWvIAr2o2JoFvBvg`, Root Directory `api-svc`).

**Faltantes en producción:** `analysis-svc` HTTP, `analysis-svc` worker (`dist/worker.js`), `payment-svc`, `notification-svc`, `admin-svc` y Redis. No existen deployments de estas piezas (ver §7).

| Pieza | URL pública actual | Estado | Qué falta | Recomendación |
|---|---|---|---|---|
| Frontend (`frontend/`) | `https://project-qtyiz.vercel.app` | **Activo** — `GET /` 200, `/login` 200, `/dashboard` 307 → `/login`. | `CORS_ORIGINS` en `api-svc` para que el navegador pueda llamarla; `NEXT_PUBLIC_APP_URL` correcto; dominio custom opcional. | Usar `https://project-qtyiz.vercel.app` como URL pública. Actualizar `NEXT_PUBLIC_APP_URL` (hoy apunta al deployment muerto `https://cobro-detector-hv0hlflqo-evigueras-projects.vercel.app`, 404). Agregar dominio custom al proyecto `cobro-detector` previa aprobación del dueño/CTO. |
| `api-svc` | `https://api-svc-ten.vercel.app` | **Activo** — `GET /` 200; `/health` 200 (`degraded` ~7.3 s a las 16:06–16:20Z; `ok` ~0.43 s a las 16:23:21Z); `POST /v1/verify` 401 `{"authenticated":false}` con clave inválida. | `CORS_ORIGINS` (ausente → default `http://localhost:3000`, `http://127.0.0.1:3000`); `SENTRY_DSN` (ausente → sin Sentry). | Definir `CORS_ORIGINS` con el origen público exacto del frontend (`https://project-qtyiz.vercel.app` y, cuando exista, el dominio custom, separados por coma). Definir `SENTRY_DSN`. Mantener `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`. |
| `analysis-svc` (HTTP) | No tiene URL pública (sondeo `https://analysis-svc-ten.vercel.app/health` → 404). | **No desplegado en producción.** Solo Docker/compose local (`3001`). | Despliegue del servicio HTTP, Redis TCP accesible y envs (`REDIS_URL`, `SUPABASE_*`, `GROQ_API_KEY`, `ANALYSIS_KEY_ENCRYPTION_KEY`, etc.). Definir `NEXT_PUBLIC_ANALYSIS_SVC_URL` en el frontend. | Decidir con CTO/dueño si se despliega. Si sí: desplegar `analysis-svc` (Vercel u otro host), crear Redis TCP alcanzable y configurar `REDIS_URL` y las envs listadas en §11.2. Si no: deshabilitar/ocultar las rutas de análisis para no mostrar funciones rotas. |
| `analysis-svc` (worker) | No tiene URL pública. | **No desplegado en producción.** Solo `docker-compose.yml` local, servicio `analysis-worker` (`node --env-file-if-exists=.env dist/worker.js`). | Host de proceso persistente (contenedor/worker) con la misma imagen, `REDIS_URL` TCP y las mismas envs de Supabase/IA/Storage que el HTTP. | Desplegar `dist/worker.js` en un host de contenedores o proceso persistente junto al Redis TCP. Sin worker, los jobs de análisis encolados no se procesan. |
| `payment-svc` | No tiene URL pública (sondeo `https://payment-svc-ten.vercel.app/health` → 404). | **No desplegado en producción.** Solo Docker/compose local (`3002`). | Despliegue + envs de Supabase/MercadoPago (`MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET`, etc.) + `PAYMENT_SVC_PUBLIC_URL` + `NEXT_PUBLIC_PAYMENT_SVC_URL` en frontend. | Si se habilita el pago, desplegar `payment-svc`, configurar webhook público de MercadoPago y `NEXT_PUBLIC_PAYMENT_SVC_URL` en `cobro-detector`. Si no se habilita, ocultar/deshabilitar checkout, planes y unlock. |
| `notification-svc` | No tiene URL pública (sondeo `https://notification-svc-ten.vercel.app/health` → 404). | **No desplegado en producción.** Solo Docker/compose local (`3003`). | Despliegue + envs `RESEND_API_KEY`, `FROM_EMAIL`, `CRON_SECRET`, `NEXT_PUBLIC_APP_URL` (y Supabase). | Desplegar si se quieren notificaciones/recordatorios, o mantener deshabilitado y no exponer esas funciones. |
| `admin-svc` | No tiene URL pública (sondeo `https://admin-svc-ten.vercel.app/health` → 404). | **No desplegado en producción.** Solo Docker/compose local (`3005`). | Despliegue + envs Supabase (y `CORS_ORIGINS`), definir `NEXT_PUBLIC_ADMIN_SVC_URL` en frontend. | Desplegar si se usará el panel admin; mientras tanto las rutas admin del frontend devuelven 404 al llamar a `api-svc`. |
| Redis | No tiene URL pública. | **No desplegado en producción.** Solo `docker-compose.yml` local (`redis:7-alpine`, `6379`). Upstash REST del frontend no sirve para `analysis-svc`. | Un Redis TCP accesible con `REDIS_URL` para `analysis-svc` HTTP y worker. | Provisionar Redis TCP gestionado o contenedor, configurar `REDIS_URL` en el HTTP y worker de `analysis-svc`, y verificar la cola con un análisis de prueba. |

**Conclusión operativa:** solo el frontend y `api-svc` están públicos. Análisis, pagos y admin están rotos desde el frontend porque `analysis-svc`, `payment-svc` y `admin-svc` no están desplegados y sus URLs no están configuradas (§11.3). CORS bloquea además las llamadas del navegador a `api-svc` hasta definir `CORS_ORIGINS`.

### 11.2 Variables de entorno requeridas por pieza (solo nombres, nunca valores)

No se listan valores. La tabla de filas actuales de Vercel está en §8. Los nombres se tomaron de `.env.example` de cada paquete, `docker-compose.yml`, `frontend/.env.example` y `.env.example` de la raíz, y se contrastaron con los `process.env.*` del código.

- **Frontend (`cobro-detector`):**
  - Supabase/Auth: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_URL`, `SUPABASE_JWT_SECRET`.
  - URLs de servicios: `NEXT_PUBLIC_API_URL` (definido en `frontend/vercel.json` = `https://api-svc-ten.vercel.app`), `NEXT_PUBLIC_ANALYSIS_SVC_URL`, `NEXT_PUBLIC_PAYMENT_SVC_URL`, `NEXT_PUBLIC_ADMIN_SVC_URL`, `NEXT_PUBLIC_AUTH_SVC_URL`. **Verificado en `frontend/src/infrastructure/http/client.ts` línea 5:** el código lee `NEXT_PUBLIC_AUTH_SVC_URL`; los `.env.example` usan `NEXT_PUBLIC_AUTH_API_URL`, nombre que el código **no** lee.
  - App/pago: `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY`, `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET`, `ADMIN_SERVICE_URL`, `GROQ_API_KEY`.
  - Storage: `NEXT_PUBLIC_STORAGE_DRIVER`, `STORAGE_DRIVER`, `NEXT_PUBLIC_STORAGE_URL_TTL_SECONDS`, `ANALYSIS_KEY_ENCRYPTION_KEY`, `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `NEXT_PUBLIC_S3_ENDPOINT`, `S3_AUTO_CREATE_BUCKET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `AWS_REGION`.
  - Rate limit/monitoreo/analytics: `UPSTASH_REDIS_URL`, `UPSTASH_REDIS_TOKEN`, `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`, `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST`, `NEXT_PUBLIC_POSTHOG_SESSION_REPLAY`, `LOG_LEVEL`.
  - **Faltan hoy en Vercel `cobro-detector`:** `NEXT_PUBLIC_ANALYSIS_SVC_URL`, `NEXT_PUBLIC_PAYMENT_SVC_URL`, `NEXT_PUBLIC_ADMIN_SVC_URL`, `NEXT_PUBLIC_AUTH_SVC_URL`, `NEXT_PUBLIC_STORAGE_DRIVER`, `ANALYSIS_KEY_ENCRYPTION_KEY`, `RESEND_API_KEY` (y `NEXT_PUBLIC_API_URL`, que se aporta por `frontend/vercel.json`). `ANALYSIS_KEY_ENCRYPTION_KEY` es la KEK compartida entre el servidor del frontend y `analysis-svc` para envelope encryption; el repo indica que debe ser la misma en ambos.
- **`api-svc`:**
  - Obligatorias para arranque (`validateStartupEnv`, `api-svc/src/index.ts` líneas 16–28): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (el cliente acepta `SUPABASE_SECRET_KEY` como fallback en `supabase-client.ts` línea 4).
  - Usadas/opcionales: `CORS_ORIGINS` (si falta en producción, línea 33 registra error y, sin `VERCEL`, sale con `process.exit(1)`; en Vercel arranca igual y aplica default localhost), `SENTRY_DSN` (líneas 38–41 y 48–54), `SUPABASE_JWT_SECRET` (fallback `JWT_SECRET`, `api-svc/src/security/supabase-jwt.ts` línea 244), `PORT` (default `3004`, línea 103; solo se usa en `app.listen` cuando `!process.env.VERCEL`), `LOG_LEVEL`, `METRICS_TOKEN`, `NODE_ENV`. `APP_URL` aparece en `api-svc/.env.example` pero no se lee en `api-svc/src` (verificado con `grep process.env`).
  - Estado actual en Vercel: solo `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`. Faltan `CORS_ORIGINS` y `SENTRY_DSN` (y `SUPABASE_JWT_SECRET`/`JWT_SECRET` no está definido; el código `getJwtSecret()` devuelve `null` si ambos faltan y falla cerrado).
- **`analysis-svc` HTTP y `analysis-worker`:**
  - De `analysis-svc/.env.example` y `docker-compose.yml`: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `SUPABASE_JWT_SECRET` (o `JWT_SECRET`), `GROQ_API_KEY`, `PORT` (`3001`), `REDIS_URL`, `QUEUE_MAX_ATTEMPTS`, `QUEUE_STALE_SECONDS`, `QUEUE_REAP_INTERVAL_SECONDS`, `QUEUE_POLL_INTERVAL_MS`, `QUEUE_HARD_SHUTDOWN_SECONDS`, `CORS_ORIGINS` (HTTP), `SENTRY_DSN`, `STORAGE_DRIVER`, `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `ANALYSIS_KEY_ENCRYPTION_KEY`, `LOG_LEVEL`, `METRICS_TOKEN`.
  - `docker-compose.yml` además pasa a HTTP y/o worker: `NODE_ENV`, `SENTRY_DSN`, `S3_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `AWS_REGION`.
  - El worker (`dist/worker.js`) requiere especialmente `REDIS_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ANALYSIS_KEY_ENCRYPTION_KEY`, `GROQ_API_KEY` y storage (`STORAGE_DRIVER` y `S3_*` si aplica); no necesita `PORT` ni `CORS_ORIGINS`.
- **`payment-svc`:**
  - De `payment-svc/.env.example`: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET`, `MERCADOPAGO_PUBLIC_KEY`, `PORT` (`3002`), `LOG_LEVEL`, `METRICS_TOKEN`.
  - De `docker-compose.yml`/código: `SUPABASE_JWT_SECRET` (o `JWT_SECRET`), `CORS_ORIGINS`, `SENTRY_DSN`, `NODE_ENV`, `NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY`, `PAYMENT_SERVICE_URL`, `PAYMENT_SVC_PUBLIC_URL`, `NEXT_PUBLIC_APP_URL`.
- **`notification-svc`:**
  - De `notification-svc/.env.example`: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `PORT` (`3003`), `CRON_SECRET`, `NEXT_PUBLIC_APP_URL`, `LOG_LEVEL`, `METRICS_TOKEN`.
  - De `docker-compose.yml`/código: `SUPABASE_JWT_SECRET` (o `JWT_SECRET`), `CORS_ORIGINS`, `SENTRY_DSN`, `NODE_ENV`, `FROM_EMAIL`.
- **`admin-svc`:**
  - De `admin-svc/.env.example`: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PORT` (`3005`), `LOG_LEVEL`, `METRICS_TOKEN`, `ADMIN_METRICS_CACHE_TTL_MS` (default `30000`).
  - De `docker-compose.yml`/código: `SUPABASE_JWT_SECRET` (o `JWT_SECRET`), `CORS_ORIGINS`, `SENTRY_DSN`, `NODE_ENV`.
- **Redis:** `REDIS_URL` (TCP para `analysis-svc`/worker, `ioredis`); `UPSTASH_REDIS_URL` y `UPSTASH_REDIS_TOKEN` (solo rate-limit REST del frontend).

### 11.3 Causa raíz de los 404 en `/v1/analyze`, `/v1/preferences` y `/v1/metrics` de `api-svc`

**1) Versión desplegada de `api-svc`.** Al inicio de la verificación, el último deploy de producción era `dpl_8pCFH8EHj8Nt5HEsxyjQBLjCDD8q` (proyecto `prj_e9oYa3XSdruyzWvIAr2o2JoFvBvg`, alias `api-svc-ten.vercel.app`), `READY`, creado `2026-12-15T01:50:11Z`, `gitSource` con `sha` `32cc06464e98759b8579185ac6d6cc63b249d4c7`:

```console
$ vercel api /v13/deployments/dpl_8pCFH8EHj8Nt5HEsxyjQBLjCDD8q --scope evigueras-projects | python3 -c "import sys,json; d=json.load(sys.stdin); print('id',d.get('id')); print('url',d.get('url')); print('readyState',d.get('readyState')); print('created',d.get('created')); print('gitSource',d.get('gitSource')); print('meta.githubCommitSha',(d.get('meta') or {}).get('githubCommitSha')); print('projectId',d.get('projectId')); print('target',d.get('target'))"
id dpl_8pCFH8EHj8Nt5HEsxyjQBLjCDD8q
url api-80ntii3ln-evigueras-projects.vercel.app
readyState READY
created None
gitSource {'ref': 'main', 'repoId': 1224093245, 'sha': '32cc06464e98759b8579185ac6d6cc63b249d4c7', 'type': 'github', 'prId': None}
meta.githubCommitSha 32cc06464e98759b8579185ac6d6cc63b249d4c7
projectId prj_e9oYa3XSdruyzWvIAr2o2JoFvBvg
target production
```

Durante la re-verificación se creó un deploy nuevo de producción (`dpl_BduwbsxWWfZLqzYNRvPfNKDq6v15`, `api-p7gllby95-evigueras-projects.vercel.app`, creado `2026-12-25T16:17:55.187Z` según `/v6/deployments`, SHA `582c6d1fcc10413b8734a4ce19afe0458c1952ca`; `meta.githubCommitSha` igual al `gitSource.sha`). La diferencia entre `32cc064` y `582c6d1` solo toca `analysis-svc/src/infrastructure/adapters/parser.ts` y sus tests (`git diff --stat 32cc064..582c6d1`), por lo que `api-svc` es funcionalmente igual.

```console
$ vercel api /v13/deployments/dpl_BduwbsxWWfZLqzYNRvPfNKDq6v15 --scope evigueras-projects | python3 -c "import sys,json; d=json.load(sys.stdin); print('id',d.get('id')); print('url',d.get('url')); print('readyState',d.get('readyState')); print('created',d.get('created')); print('gitSource',d.get('gitSource')); print('meta.githubCommitSha',(d.get('meta') or {}).get('githubCommitSha')); print('projectId',d.get('projectId')); print('target',d.get('target'))"
id dpl_BduwbsxWWfZLqzYNRvPfNKDq6v15
url api-p7gllby95-evigueras-projects.vercel.app
readyState READY
created None
gitSource {'ref': 'main', 'repoId': 1224093245, 'sha': '582c6d1fcc10413b8734a4ce19afe0458c1952ca', 'type': 'github', 'prId': None}
meta.githubCommitSha 582c6d1fcc10413b8734a4ce19afe0458c1952ca
projectId prj_e9oYa3XSdruyzWvIAr2o2JoFvBvg
target production
```

**2) `api-svc` no es un gateway/proxy.** En `32cc064` y en `origin/main` (`582c6d1`), `api-svc/src/index.ts` solo registra:
- `healthRoutes` (línea 87), `authRoutes` (línea 88) y `metricsRoutes` (línea 89), además de middleware (`cors` línea 75, `rateLimit` línea 81, seguridad/logging/errores líneas 62–65).
- `api-svc/src/routes/auth.ts`: `POST /v1/verify` (línea 20) y `GET /v1/keys/:userId` (línea 42).
- `api-svc/src/routes/health.ts`: `GET /` (línea 5) y `GET /health` (línea 9).
- `api-svc/src/infrastructure/http/metrics-route.ts`: `GET /metrics` (línea 30; devuelve 404 si `METRICS_TOKEN` está vacío).
- No hay más rutas registradas:

```console
$ grep -rnE "app\.(get|post|put|delete|patch)\(" api-svc/src/routes/
api-svc/src/routes/health.ts:5:  app.get('/', async () => {
api-svc/src/routes/health.ts:9:  app.get('/health', async (request, reply) => {
api-svc/src/routes/auth.ts:20:  app.post('/v1/verify', {
api-svc/src/routes/auth.ts:42:  app.get('/v1/keys/:userId', async (request, reply) => {
```

- `api-svc/vercel.json` solo contiene `framework`, `buildCommand` e `installCommand` — **sin `routes`, `rewrites` ni proxies**:

```json
{
  "framework": "fastify",
  "buildCommand": "npm run build",
  "installCommand": "npm install"
}
```

- `vercel.json` de la raíz tampoco tiene rewrites/routes:

```json
{
  "buildCommand": "npm run build",
  "installCommand": "npm install",
  "outputDirectory": ".next"
}
```

- Respuesta real de `GET https://api-svc-ten.vercel.app/`:

```console
$ curl -sS -m 45 -w '\nHTTP %{http_code}\n' https://api-svc-ten.vercel.app/
{"service":"api-svc","version":"1.0.0","endpoints":["/health","/v1/verify","/v1/keys/:userId"]}
HTTP 200
```

**3) Dónde viven realmente esas rutas:**
- `POST /v1/analyze` y `GET /v1/analyses/:id` → `analysis-svc/src/routes/analyze.ts` líneas 47 y 18 (registradas en `analysis-svc/src/index.ts` líneas 95–97).
- `POST /v1/preferences` → `payment-svc/src/routes/payments.ts` línea 43. El mismo archivo define además `POST /v1/webhook` (línea 72), `POST /v1/unlock` (línea 95) y `GET /v1/orders/:id` (línea 135); se registra en `payment-svc/src/index.ts` líneas 84–86.
- `GET /v1/metrics` y `GET /v1/health` → `admin-svc/src/routes/admin.ts` líneas 73 y 83 (además `GET /v1/intelligence` línea 88); se registran en `admin-svc/src/index.ts` líneas 84–86.
- `notification-svc` define `GET /health`, `POST /v1/send-analysis-notification` (`notification-svc/src/routes/notifications.ts` línea 31), `POST /v1/events` (línea 66) y `POST /v1/claim-reminders/run` (`notification-svc/src/routes/claim-reminders.ts` línea 43).

**4) Por qué el frontend las manda a `api-svc`.** `frontend/src/infrastructure/http/client.ts` líneas 1–5:

```ts
const API_GATEWAY = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3004'
const ANALYSIS_SVC = process.env.NEXT_PUBLIC_ANALYSIS_SVC_URL ?? API_GATEWAY
const PAYMENT_SVC = process.env.NEXT_PUBLIC_PAYMENT_SVC_URL ?? API_GATEWAY
const ADMIN_SVC = process.env.NEXT_PUBLIC_ADMIN_SVC_URL ?? API_GATEWAY
const AUTH_SVC = process.env.NEXT_PUBLIC_AUTH_SVC_URL ?? API_GATEWAY
```

En Vercel `cobro-detector` solo está definido `NEXT_PUBLIC_API_URL` vía `frontend/vercel.json` (`"NEXT_PUBLIC_API_URL": "https://api-svc-ten.vercel.app"`). Faltan `NEXT_PUBLIC_ANALYSIS_SVC_URL`, `NEXT_PUBLIC_PAYMENT_SVC_URL`, `NEXT_PUBLIC_ADMIN_SVC_URL` y `NEXT_PUBLIC_AUTH_SVC_URL`, por lo que las cuatro caen a `API_GATEWAY` (`api-svc-ten.vercel.app`). `AUTH_SVC` cayendo a `api-svc` es correcto para `/v1/verify` y `/v1/keys/:userId` (esas rutas sí están en `api-svc`); las de análisis, pagos y admin no.

**5) Respuesta real de `api-svc` (2026-12-25T16:27:14Z):**

```console
$ curl -sS -m 45 -X POST -H 'content-type: application/json' -d '{}' -w '\nHTTP %{http_code} time=%{time_total}s\n' https://api-svc-ten.vercel.app/v1/analyze
{"error":"Not Found","requestId":"a3c430c2-cc5b-4ddd-8888-dd994f242a59"}
HTTP 404 time=0.319180s
$ curl -sS -m 45 -X POST -H 'content-type: application/json' -d '{}' -w '\nHTTP %{http_code} time=%{time_total}s\n' https://api-svc-ten.vercel.app/v1/preferences
{"error":"Not Found","requestId":"09adb1e1-07d3-4676-a5e9-51995f5a3b7b"}
HTTP 404 time=0.322129s
$ curl -sS -m 45 -w '\nHTTP %{http_code} time=%{time_total}s\n' https://api-svc-ten.vercel.app/v1/metrics
{"error":"Not Found","requestId":"e5c55edb-fc2e-4f87-b0b4-5f90a1edf75d"}
HTTP 404 time=0.355623s
```

**Conclusión de causa raíz:** no es un bug de `api-svc` ni le faltan rutas que debería tener. Es que (a) `analysis-svc`, `payment-svc` y `admin-svc` no están desplegados en producción y (b) el frontend no tiene configuradas sus URLs (`NEXT_PUBLIC_ANALYSIS_SVC_URL`, `NEXT_PUBLIC_PAYMENT_SVC_URL`, `NEXT_PUBLIC_ADMIN_SVC_URL`, `NEXT_PUBLIC_AUTH_SVC_URL`), por lo que reutiliza `api-svc` como gateway y este no hace proxy. Solución: desplegar esos servicios y definir las URLs en `cobro-detector`, o implementar un proxy/rewrite delante de `api-svc` (decisión de arquitectura de CTO). **No se debe tocar producción ahora.**

### 11.4 Supabase: estado y qué se requiere del dueño (sin pedir tokens por chat)

**Evidencia del estado reportado a las 16:06–16:20Z (2026-12-25):**
- El bundle público del frontend (`https://project-qtyiz.vercel.app`, CSP `connect-src` y chunks JS) referencia `https://mcwqqcngfibhgluvixlu.supabase.co`.
- A las 16:06–16:20Z ese host era **NXDOMAIN** (Cloudflare DoH `Status=3` con SOA `supabase.co`; `dig @8.8.8.8` → `status: NXDOMAIN`) — comandos y salidas completas en §5. En ese momento no se podía distinguir remotamente si el proyecto Supabase estaba pausado, eliminado o si la URL era incorrecta.
- `https://api-svc-ten.vercel.app/health` respondía HTTP 200 `{"status":"degraded","checks":{"supabase":"degraded"}}` en ~7,3–7,6 s (3 mediciones consecutivas: `7.336930s`, `7.325957s`, `7.346556s`); `POST /v1/verify` con clave inválida → HTTP 401 `{"authenticated":false}`.

**Estado observado a partir de las 16:23:10Z (ver §3.3 y §5):**
- `mcwqqcngfibhgluvixlu.supabase.co` pasó a resolver (`NOERROR`, A `104.18.38.10` y `172.64.149.246`).
- El host responde como gateway de Supabase: `GET /auth/v1/health` y `GET /rest/v1/` → HTTP 401 `{"message":"No API key found in request",...}` con header `sb-project-ref: mcwqqcngfibhgluvixlu`.
- `GET https://api-svc-ten.vercel.app/health` pasó a HTTP 200 `{"status":"ok","checks":{"supabase":"ok"}}` (~0.41–0.49 s).
- No se observaron cambios en las env vars de Vercel ni deploys nuevos después de las 16:17:55Z; no se verificó la causa del cambio ni se probó login/registro/recuperación/Storage de extremo a extremo.

**Qué se requiere exactamente del dueño (no pedir tokens en texto abierto):**
1. Entrar al dashboard de Supabase (proyecto `mcwqqcngfibhgluvixlu`, https://supabase.com/dashboard/project/mcwqqcngfibhgluvixlu) y confirmar si el proyecto existe, está pausado o fue eliminado; si está pausado, restaurarlo; si no es el proyecto correcto, indicar el `project ref`/host activo.
2. Cargar/actualizar en Vercel los valores de `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY` (proyecto `cobro-detector`) y `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` (proyectos `cobro-detector` y `api-svc`), directamente desde la configuración segura de Vercel (nunca por chat), y redeployar.
3. Para reconciliar `supabase_migrations.schema_migrations` (Supabase Preview): configurar el acceso en el entorno controlado del dueño (login del dashboard o `SUPABASE_ACCESS_TOKEN`/`DATABASE_URL` como variables de entorno locales/CI, nunca pegadas en texto), y decidir si se apaga “Deploy to production” de la integración GitHub–Supabase para que ningún merge aplique SQL automáticamente a producción.

### 11.5 Advertencia operativa

**Nada de desplegar ni cambiar configuración de producción sin pasar por CTO y el dueño.** Este PR es solo documentación (`docs/runbooks/produccion.md`) + script de smoke (`scripts/prod-smoke.sh`); no ejecuta cambios en Vercel, Supabase, GitHub ni en los servicios de producción.

---

## 12. Script de smoke

Archivo: `scripts/prod-smoke.sh` (ejecutable, `chmod +x`). Dependencias: `bash`, `curl`, `grep`, `sed`, `awk`, `mktemp`; `dig` o `host` opcionales (si faltan, el check DNS es `SKIP`).

### Uso

```bash
bash scripts/prod-smoke.sh
bash scripts/prod-smoke.sh --help
```

Variables de entorno (overrides):
- `FRONTEND_URL` — default `https://project-qtyiz.vercel.app`
- `API_URL` — default `https://api-svc-ten.vercel.app`
- `TIMEOUT` — default `45` segundos por petición (`api_health` usa mínimo 45 s)

Ejemplo: `FRONTEND_URL=https://project-qtyiz.vercel.app API_URL=https://api-svc-ten.vercel.app TIMEOUT=60 bash scripts/prod-smoke.sh`

### Qué chequea

1. `frontend_root`: `GET ${FRONTEND_URL}/` → HTTP 200 y body con `CobroDetector`. Si redirige a `vercel.com/sso-api` → FAIL con mensaje de protección SSO.
2. `frontend_login`: `GET ${FRONTEND_URL}/login` → HTTP 200.
3. `frontend_dashboard_redirect`: `GET ${FRONTEND_URL}/dashboard` → HTTP 307/302 y `location` termina en `/login`.
4. `api_root`: `GET ${API_URL}/` → HTTP 200 y body con `"service":"api-svc"`.
5. `api_health`: `GET ${API_URL}/health` con timeout mínimo 45 s → HTTP 200 y campo JSON `status` igual a `ok`. Si es `degraded`/`down` → FAIL mostrando el body (limitado).
6. `api_cors`: `OPTIONS ${API_URL}/v1/keys/probe` con `Origin: ${FRONTEND_URL}`, `Access-Control-Request-Method: GET`, `Access-Control-Request-Headers: authorization,content-type` → header `access-control-allow-origin` presente e igual a `${FRONTEND_URL}` (nombre de header case-insensitive). Si falta → FAIL.
7. `frontend_supabase_dns`: extrae un host `https://[a-z0-9-]+\.supabase\.co` de la respuesta de `${FRONTEND_URL}/` (header CSP y/o body); si lo encuentra y hay `dig`/`host`, verifica que resuelva; si no resuelve → FAIL. Si no encuentra host o no hay herramienta DNS → SKIP.

### Códigos de salida

- `0` — 0 failures (todos PASS o SKIP).
- `1` — al menos un FAIL.
- `2` — error de uso (argumento desconocido) o falta `curl`.

### Salidas reales observadas

`bash -n scripts/prod-smoke.sh` → exit `0`.

Ejecución real más reciente, del `2026-12-25T16:28:17Z` (después de que Supabase volviera a resolver):

```console
$ date -u +%Y-%m-%dT%H:%M:%SZ
2026-12-25T16:28:17Z
$ bash scripts/prod-smoke.sh; echo "EXIT_CODE=$?"
PASS frontend_root http=200 time=0.354082s - HTTP 200 y body contiene CobroDetector
PASS frontend_login http=200 time=0.225146s - HTTP 200
PASS frontend_dashboard_redirect http=307 time=0.197426s - location=/login
PASS api_root http=200 time=0.314419s - HTTP 200 y body contiene "service":"api-svc"
PASS api_health http=200 time=0.428422s - HTTP 200 y status=ok
FAIL api_cors http=204 time=0.324978s - falta header access-control-allow-origin para Origin: https://project-qtyiz.vercel.app
PASS frontend_supabase_dns http=200 time=0.354082s - host=mcwqqcngfibhgluvixlu.supabase.co resuelve: 104.18.38.10 172.64.149.246

6 passed, 1 failed, 0 skipped
EXIT_CODE=1
```

Ejecución real anterior, del `2026-12-25T16:20:20Z` (cuando Supabase aún era NXDOMAIN y `/health` estaba `degraded`):

```console
$ date -u +%Y-%m-%dT%H:%M:%SZ
2026-12-25T16:20:20Z
$ bash scripts/prod-smoke.sh; echo "EXIT_CODE=$?"
PASS frontend_root http=200 time=0.478809s - HTTP 200 y body contiene CobroDetector
PASS frontend_login http=200 time=0.647508s - HTTP 200
PASS frontend_dashboard_redirect http=307 time=0.349602s - location=/login
PASS api_root http=200 time=0.336719s - HTTP 200 y body contiene "service":"api-svc"
FAIL api_health http=200 time=7.335217s - status=degraded (esperado ok); body={"status":"degraded","service":"api-svc","timestamp":"2026-12-25T16:20:29.536Z","checks":{"supabase":"degraded"}}
FAIL api_cors http=204 time=0.325491s - falta header access-control-allow-origin para Origin: https://project-qtyiz.vercel.app
FAIL frontend_supabase_dns http=204 time=0.325491s - host=mcwqqcngfibhgluvixlu.supabase.co no resuelve (dig +short vacío / NXDOMAIN)

4 passed, 3 failed, 0 skipped
EXIT_CODE=1
```

**Interpretación:** el script refleja el estado real en cada momento y **no** se ajustó para devolver 0. A las 16:20:20Z fallaba en 3 checks (`api_health` por Supabase `degraded`, `api_cors` sin `access-control-allow-origin` para el origen público y `frontend_supabase_dns` por NXDOMAIN). A partir de las 16:23:10Z, tras resolverse el DNS de Supabase y volver `status=ok`, falla solo `api_cors` y sigue saliendo con código 1 (última ejecución: 16:28:17Z, 6 passed / 1 failed). Mientras `CORS_ORIGINS` no incluya `https://project-qtyiz.vercel.app` (o el dominio público vigente), el navegador bloqueará las llamadas del frontend a `api-svc`.

---

## 13. Apéndice de comandos reproducibles

### Vercel (solo lectura)

```bash
vercel project ls --scope evigueras-projects
vercel domains ls --scope evigueras-projects
vercel project inspect cobro-detector --scope evigueras-projects
vercel project inspect api-svc --scope evigueras-projects
vercel env ls --scope evigueras-projects --project cobro-detector
vercel env ls --scope evigueras-projects --project api-svc
vercel alias ls --scope evigueras-projects
vercel api /v9/projects/cobro-detector/domains --scope evigueras-projects
vercel api /v9/projects/api-svc/domains --scope evigueras-projects
vercel api /v9/projects/cobro-detector --scope evigueras-projects
vercel api /v9/projects/api-svc --scope evigueras-projects
vercel api '/v6/deployments?projectId=prj_fdK5ePHSjJddkoD1p88W1yFYifva&target=production&limit=3' --scope evigueras-projects
vercel api '/v6/deployments?projectId=prj_e9oYa3XSdruyzWvIAr2o2JoFvBvg&target=production&limit=3' --scope evigueras-projects
vercel api /v2/deployments/dpl_Aepv6i4V1qZSVPXA76YhJHPw5meN/aliases --scope evigueras-projects
vercel api /v2/deployments/dpl_BduwbsxWWfZLqzYNRvPfNKDq6v15/aliases --scope evigueras-projects
vercel inspect dpl_Aepv6i4V1qZSVPXA76YhJHPw5meN --logs --scope evigueras-projects
vercel inspect dpl_36BhswoXC36ZfJzG4kiCLZDNNxxK --logs --scope evigueras-projects
vercel inspect dpl_BduwbsxWWfZLqzYNRvPfNKDq6v15 --logs --scope evigueras-projects
```

### GitHub deployments

```bash
gh api repos/eviguera/cobro-detector/deployments --paginate --jq '.[] | [.created_at, .environment, .sha] | @tsv'
gh api repos/eviguera/cobro-detector/deployments --paginate --jq '.[].environment' | sort | uniq -c
gh api 'repos/eviguera/cobro-detector/deployments?per_page=15' --jq '.[] | [.id,.created_at,.environment,.sha[0:7]] | @tsv'
```

### HTTP (solo GET/OPTIONS lectura; salvo el POST de sondeo con `{}` / clave inválida sin efectos)

```bash
# Frontend público
curl -sS -m 45 -o /tmp/pd_home.html -w 'HTTP %{http_code} time=%{time_total}s\n' https://project-qtyiz.vercel.app/
grep -o '<title>[^<]*</title>' /tmp/pd_home.html
grep -o 'content="https://cobro-detector-hv0hlflqo-evigueras-projects.vercel.app"' /tmp/pd_home.html | head -1
grep -o 'https://[a-z0-9-]*\.supabase\.co' /tmp/pd_home.html | sort -u | head
curl -sS -m 45 -o /dev/null -w 'HTTP %{http_code} time=%{time_total}s\n' https://project-qtyiz.vercel.app/login
curl -sS -m 45 -o /dev/null -D - https://project-qtyiz.vercel.app/dashboard | grep -iE '^HTTP|^location'
curl -sS -m 45 -o /dev/null -D - https://project-qtyiz.vercel.app/precios | grep -iE '^HTTP|^location'
curl -sS -m 45 -o /dev/null -w 'GET HTTP %{http_code}\n' https://project-qtyiz.vercel.app/api/storage/download-url
curl -sS -m 45 -X POST -H 'content-type: application/json' -d '{}' -w '\nPOST HTTP %{http_code}\n' https://project-qtyiz.vercel.app/api/storage/download-url

# 404 y SSO de alias
curl -sS -m 45 -w '\nHTTP %{http_code} time=%{time_total}s\n' https://cobro-detector.vercel.app/
curl -sS -m 45 -D - -o /tmp/pd_sso.html https://cobro-detector-evigueras-projects.vercel.app/ | grep -iE '^HTTP|^location'
curl -sS -m 45 -D - -o /dev/null https://cobro-detector-git-main-evigueras-projects.vercel.app/ | grep -iE '^HTTP|^location'
curl -sS -m 45 -D - -o /dev/null https://api-svc-evigueras-projects.vercel.app/health | grep -iE '^HTTP|^location'
curl -sS -m 45 -o /dev/null -w 'HTTP %{http_code}\n' https://cobro-detector-hv0hlflqo-evigueras-projects.vercel.app/

# api-svc
curl -sS -m 45 -w '\nHTTP %{http_code} time=%{time_total}s\n' https://api-svc-ten.vercel.app/
curl -sS -m 45 -w '\nHTTP %{http_code} time=%{time_total}s\n' https://api-svc-ten.vercel.app/health
curl -sS -m 45 -X POST -H 'content-type: application/json' -d '{"apiKey":"probe-invalid-key"}' -w '\nHTTP %{http_code} time=%{time_total}s\n' https://api-svc-ten.vercel.app/v1/verify
for p in /v1/analyze /v1/preferences /v1/metrics /v1/analyses /v1/payments /v1/admin /v1/credits /v1/checkout; do printf 'POST %s -> ' "$p"; curl -sS -m 45 -X POST -H 'content-type: application/json' -d '{}' -o /dev/null -w 'HTTP %{http_code}\n' "https://api-svc-ten.vercel.app$p"; done

# Servicios no desplegados
for h in payment-svc-ten notification-svc-ten admin-svc-ten analysis-svc-ten; do printf '%s -> ' "$h"; curl -sS -m 45 -o /dev/null -w 'HTTP %{http_code}\n' "https://$h.vercel.app/health"; done

# CORS preflight
curl -sS -m 45 -X OPTIONS -D - -o /dev/null -H 'Origin: https://project-qtyiz.vercel.app' -H 'Access-Control-Request-Method: GET' -H 'Access-Control-Request-Headers: authorization,content-type' -w 'HTTP %{http_code} time=%{time_total}s\n' https://api-svc-ten.vercel.app/v1/keys/test
curl -sS -m 45 -X OPTIONS -D - -o /dev/null -H 'Origin: http://localhost:3000' -H 'Access-Control-Request-Method: GET' -H 'Access-Control-Request-Headers: authorization,content-type' -w 'HTTP %{http_code} time=%{time_total}s\n' https://api-svc-ten.vercel.app/v1/keys/test
```

### DNS

```bash
dig @8.8.8.8 mcwqqcngfibhgluvixlu.supabase.co +noall +comments +authority
curl -sS -m 30 'https://cloudflare-dns.com/dns-query?name=mcwqqcngfibhgluvixlu.supabase.co&type=A' -H 'accept: application/dns-json' -w '\nHTTP %{http_code}\n'
```

### Repositorio (greps y archivos)

```bash
grep -rn "checkStrictRateLimit\|checkAuthRateLimit" frontend/src --include='*.ts' --include='*.tsx'
grep -n "CORS_ORIGINS\|defaultOrigins\|SENTRY_DSN" api-svc/src/index.ts
grep -n "statusCode\|overall" api-svc/src/routes/health.ts
grep -n "redisUrl\|REDIS_URL" analysis-svc/src/infrastructure/queue-connection.ts
grep -n "Ratelimit.slidingWindow" frontend/src/lib/rate-limit.ts
grep -n "API_GATEWAY\|ANALYSIS_SVC\|PAYMENT_SVC\|ADMIN_SVC\|AUTH_SVC" frontend/src/infrastructure/http/client.ts
grep -rn "supabase.co" frontend/src/lib/supabase
cat frontend/vercel.json
cat docker-compose.yml
cat .env.example
cat .github/workflows/ci.yml
```

### Smoke

```bash
bash -n scripts/prod-smoke.sh
bash scripts/prod-smoke.sh; echo "EXIT_CODE=$?"
bash scripts/prod-smoke.sh --help
```
