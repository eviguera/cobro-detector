# QA Item 10 — `npm audit` real, Next 14.2.35 → 16 y `scripts/qa-check.ts`

**Worktree:** `/Users/eduardoviguera/orca/workspaces/cobro-detector/qa-seguridad-audit-next16`
**Rama:** `eviguera/qa-seguridad-audit-next16`
**HEAD de la corrida:** `582c6d1fcc10413b8734a4ce19afe0458c1952ca` (igual a `origin/main`; la matriz inicial se midió en `32cc06464e98759b8579185ac6d6cc63b249d4c7` y se re-verificó idéntica en `582c6d1`, ver §2.6)
**Commit base inicial de la matriz:** `32cc06464e98759b8579185ac6d6cc63b249d4c7` (`origin/main` al 13:07 -03)
**Fecha/hora de la corrida:** Fri Dec 25 13:07:35 -03 2026 (inicio) — 13:32 -03 2026 (fin)
**Node:** `v24.21.0` · **npm:** `11.19.0`
**Método:** solo lectura sobre el repo. Se hicieron únicamente `npm ci` en cada paquete (sin cambios de código, sin commits, sin push) y se escribió este informe como archivo sin trackear. No se tocó `/Users/eduardoviguera/orca/cobro-detector` salvo lectura puntual e inspección pasiva de su `frontend/package.json` / `git` (ver §6).

---

## 0. Hallazgo principal (leer antes que nada)

1. **`origin/main` YA está migrado a Next.js 16.5.1 + React 19.3.1.**
   El commit `07aa6b5e16e239b82c4985d1351dccb889ec854b` — *"chore(frontend): upgrade Next.js a 16.x (React 19, flat eslint config)"*, autor Eduardo Viguera, fecha **2026-12-14 20:54:44 -0300** — está en el historial de `origin/main` (HEAD `32cc064`).
   `frontend/package.json` declara `"next": "^16.5.1"`, `"react": "^19.3.1"`, `"react-dom": "^19.3.1"`, `"@types/react": "^19.3.4"`, `"eslint": "^9"`, `"eslint-config-next": "^16.5.1"`, y `frontend/package-lock.json` resuelve `next@16.5.1`, `react@19.3.1`, `react-dom@19.3.1`, `@next/mdx@16.5.1`, `@sentry/nextjs@11.27.0`, `eslint-config-next@16.5.1`.
2. **La premisa de la tarea ("Next 14.2.35", `@next/mdx ^16.2.6`, `@sentry/nextjs 11.11.0`, `eslint-config-next ^14.2.35`) corresponde al checkout del owner, rama `incubadora` @ `b727965281ee7d39ae87e7abc6b516d36ece98f0`**, que es el merge-base y está **21 commits por detrás** de `origin/main`. Ese checkout no fue modificado. En `origin/main` el estado Next 14.2.35 existió hasta el commit padre de `07aa6b5`, `c0217943d6a7eced8f9af54a819c3acb2381e3ac`, donde `next` resolvía `14.2.35`.
3. **Auditoría de producción hoy (HEAD `582c6d1`, `npm audit --omit=dev`; matriz inicial en `32cc064`, re-verificada idéntica en `582c6d1`):** 0 critical en producción en los 6 paquetes.
   - `frontend`: 2 high (`exceljs` directo y `unzipper` transitivo) — sin critical.
   - `analysis-svc`, `api-svc`, `payment-svc`, `notification-svc`, `admin-svc`: 1 moderate cada uno (`semver` 7.8.4 transitivo vía `fastify@5.12.8`).
   - root: 0.
4. **Contra el estado histórico Next 14.2.35 (`c021794`):** `npm audit --package-lock-only --omit=dev` reporta 3 vulnerabilidades: `next` **critical** (`<=15.5.28`, fix `16.5.3`), `exceljs` high y `unzipper` high. Según OSV, `next@14.2.35` acumula **26 advisories** (3 CRITICAL, 9 HIGH, 12 MODERATE, 2 LOW); `next@16.5.1` acumula **0**.
5. **`scripts/qa-check.ts`:**
   - Sin `.env.local`: **37 pasaron, 1 fallaron**, exit 1. Único fallo: `Archivo .env.local existe` (precondición de entorno; `.env.local` está gitignored).
   - Con `.env.local` mínimo de placeholders (`NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321`, borrado luego): **38 pasaron, 0 fallaron**, exit 0.
   - `ts-node` **no** está instalado localmente; `npx` resolvió `ts-node@10.9.2` desde su caché (`~/.npm/_npx/1bf7c3c15bf47d04`).
6. **Gates actuales del frontend (Next 16.5.1):** `typecheck:ci` exit 0; `npm test` 20 suites / 124 tests passed, 1 suite / 4 tests skipped, exit 0; `npm run lint` exit 0 con 52 warnings y 0 errores; `npm run build` exit 0 (Turbopack) con 2 warnings de configuración Next 16: `experimental.instrumentationHook` inválido y convención `middleware` deprecada.
7. **Trabajo pendiente recomendado (solo PR, sin tocar producción):** quitar `experimental.instrumentationHook`, migrar `src/middleware.ts` → `src/proxy.ts`, commitear los cambios que `next build` hace a `frontend/tsconfig.json`, subir `semver` (>=7.8.6) en los 5 servicios, evaluar override `unzipper@^0.12.5` en frontend, corregir los dev-only criticals (`vite`, `cross-spawn`) y, opcionalmente, subir `next` 16.5.1 → 16.5.3.

---

## 1. Encabezado / estado inicial

Comandos ejecutados al inicio, en el worktree:

```text
$ pwd && git rev-parse HEAD && git log --oneline -1 && git status --short && node -v && npm -v && date
/Users/eduardoviguera/orca/workspaces/cobro-detector/qa-seguridad-audit-next16
32cc06464e98759b8579185ac6d6cc63b249d4c7
32cc064 feat(backend): 5 mejoras sostenibles en microservicios (observabilidad, paginación, hardening, métricas/caché) (#29)
v24.21.0
11.19.0
Fri Dec 25 13:07:35 -03 2026
```

```text
$ git branch --show-current && git rev-parse origin/main
eviguera/qa-seguridad-audit-next16
32cc06464e98759b8579185ac6d6cc63b249d4c7
```

`git status --short` quedó vacío al inicio y al final de la corrida (solo `node_modules/` ignorados).

> Actualización posterior (misma fecha, 13:28 -03): por ampliación de la entrega se hizo `git fetch origin && git merge --ff-only origin/main`, quedando el worktree en `582c6d1fcc10413b8734a4ce19afe0458c1952ca` (`origin/main`). Se re-verificaron las auditorías (§2.6) y `analysis-svc` tests; todas las conclusiones siguen vigentes. El informe `QA_ITEM10_REPORT.md` se copió luego a `docs/qa/item-10-npm-audit-next16-plan-2026-12-25.md` y se commiteó solo ese archivo en una rama de docs (ver sección final de entrega en la respuesta del worker).

---

## 2. Matriz `npm audit --omit=dev` por paquete (hoy, 2026-12-25)

### 2.0 Instalación previa

Ningún paquete tenía `node_modules/` al inicio (`frontend no node_modules`, `analysis-svc no node_modules`, etc.). Se ejecutó `npm ci` en los 6 paquetes y en la raíz:

```text
$ cd <pkg> && npm ci
frontend         exit=0   added 1359 packages, and audited 1360 packages in 2m
analysis-svc     exit=0   added 348 packages, and audited 349 packages in 1m
api-svc           exit=0   added 235 packages, and audited 236 packages in 1m
payment-svc       exit=0   added 237 packages, and audited 238 packages in 1m
notification-svc  exit=0   added 236 packages, and audited 237 packages in 1m
admin-svc         exit=0   added 235 packages, and audited 236 packages in 1m
root               exit=0   added 8 packages, and audited 9 packages in 15s
```

Comandos exactos por paquete:

```sh
cd <pkg> && npm audit --omit=dev
cd <pkg> && npm audit --omit=dev --json > /tmp/audit-<pkg>.json
```

### 2.1 Tabla resumen

> Nota de SHAs: la matriz de esta tabla se ejecutó primero en `32cc06464e98759b8579185ac6d6cc63b249d4c7`. `origin/main` avanzó luego a `582c6d1fcc10413b8734a4ce19afe0458c1952ca` (commit que solo toca `analysis-svc/src/infrastructure/adapters/parser.ts`, su test y un test ESM nuevo; `git diff --name-only 32cc064 582c6d1 -- '*/package.json' '*/package-lock.json' package.json package-lock.json` devolvió 0 archivos). La re-ejecución completa de `npm audit --omit=dev` en `582c6d1` dio exactamente la misma matriz; ver §2.6 con salida cruda.

| Paquete | Commit SHA | critical | high | moderate | low | total | exit `npm audit --omit=dev` | exit `--json` |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| `frontend` | `32cc06464e98759b8579185ac6d6cc63b249d4c7` | 0 | 2 | 0 | 0 | 2 | 1 | 1 |
| `analysis-svc` | `32cc06464e98759b8579185ac6d6cc63b249d4c7` | 0 | 0 | 1 | 0 | 1 | 1 | 1 |
| `api-svc` | `32cc06464e98759b8579185ac6d6cc63b249d4c7` | 0 | 0 | 1 | 0 | 1 | 1 | 1 |
| `payment-svc` | `32cc06464e98759b8579185ac6d6cc63b249d4c7` | 0 | 0 | 1 | 0 | 1 | 1 | 1 |
| `notification-svc` | `32cc06464e98759b8579185ac6d6cc63b249d4c7` | 0 | 0 | 1 | 0 | 1 | 1 | 1 |
| `admin-svc` | `32cc06464e98759b8579185ac6d6cc63b249d4c7` | 0 | 0 | 1 | 0 | 1 | 1 | 1 |
| root (`package.json` raíz) | `32cc06464e98759b8579185ac6d6cc63b249d4c7` | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

### 2.2 Detalle por paquete + salida cruda

#### `frontend`

Comando:

```text
$ cd frontend && npm audit --omit=dev
# npm audit report

unzipper  <=0.12.4
Severity: high
unzipper: Zip Slip Arbitrary File Write via Sibling-Prefix Path Validation Bypass - https://github.com/advisories/GHSA-2756-j7rr-9464
fix available via `npm audit fix --force`
Will install exceljs@1.7.0, which is a breaking change
node_modules/unzipper
  exceljs  >=1.8.0
  Depends on vulnerable versions of unzipper
  node_modules/exceljs

2 high severity vulnerabilities

To address all issues (including breaking changes), run:
  npm audit fix --force
exit=1
```

Filas detalladas (del `--json`):

| Paquete | Severidad | Directo/Transitivo | `range` | `fixAvailable` | `via` |
|---|---|---|---|---|---|
| `exceljs` | high | directo (`isDirect: true`) | `>=1.8.0` | `{"name":"exceljs","version":"1.7.0","isSemVerMajor":true}` | `["unzipper"]` |
| `unzipper` | high | transitivo (`isDirect: false`) | `<=0.12.4` | `{"name":"exceljs","version":"1.7.0","isSemVerMajor":true}` | Título: `unzipper: Zip Slip Arbitrary File Write via Sibling-Prefix Path Validation Bypass`; URL: `https://github.com/advisories/GHSA-2756-j7rr-9464`; `severity: high`; `range: <=0.12.4`; `cwe: ["CWE-22"]`; `cvss: {score: 8.1, vectorString: "CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:N/I:H/A:H"}` |

`/tmp/audit-frontend.json` completo:

```json
{
  "auditReportVersion": 2,
  "vulnerabilities": {
    "exceljs": {
      "name": "exceljs",
      "severity": "high",
      "isDirect": true,
      "via": [
        "unzipper"
      ],
      "effects": [],
      "range": ">=1.8.0",
      "nodes": [
        "node_modules/exceljs"
      ],
      "fixAvailable": {
        "name": "exceljs",
        "version": "1.7.0",
        "isSemVerMajor": true
      }
    },
    "unzipper": {
      "name": "unzipper",
      "severity": "high",
      "isDirect": false,
      "via": [
        {
          "source": 1252759,
          "name": "unzipper",
          "dependency": "unzipper",
          "title": "unzipper: Zip Slip Arbitrary File Write via Sibling-Prefix Path Validation Bypass",
          "url": "https://github.com/advisories/GHSA-2756-j7rr-9464",
          "severity": "high",
          "cwe": [
            "CWE-22"
          ],
          "cvss": {
            "score": 8.1,
            "vectorString": "CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:N/I:H/A:H"
          },
          "range": "<=0.12.4"
        }
      ],
      "effects": [
        "exceljs"
      ],
      "range": "<=0.12.4",
      "nodes": [
        "node_modules/unzipper"
      ],
      "fixAvailable": {
        "name": "exceljs",
        "version": "1.7.0",
        "isSemVerMajor": true
      }
    }
  },
  "metadata": {
    "vulnerabilities": {
      "info": 0,
      "low": 0,
      "moderate": 0,
      "high": 2,
      "critical": 0,
      "total": 2
    },
    "dependencies": {
      "prod": 470,
      "dev": 910,
      "optional": 131,
      "peer": 8,
      "peerOptional": 0,
      "total": 1475
    }
  }
}
```

Prueba de quién lo arrastra:

```text
$ cd frontend && npm ls exceljs unzipper semver --omit=dev
cobro-detector@0.1.0 /Users/eduardoviguera/orca/workspaces/cobro-detector/qa-seguridad-audit-next16/frontend
├─┬ exceljs@4.4.0
│ └── unzipper@0.10.14
└─┬ next@16.5.1
  └─┬ sharp@0.35.6
    └── semver@7.8.6

exit=0
```

Nota: `semver@7.8.6` de `sharp` ya está parcheado; no aparece en el audit de `frontend`.

#### `analysis-svc`

```text
$ cd analysis-svc && npm audit --omit=dev
# npm audit report

semver  7.0.0 - 7.8.5
Severity: moderate
node-semver has Regular Expression Denial of Service (ReDoS) in range parsing - https://github.com/advisories/GHSA-rfgr-cjwv-66j6
fix available via `npm audit fix`
node_modules/semver

1 moderate severity vulnerability

To address all issues, run:
  npm audit fix
exit=1
```

Fila detallada:

| Paquete | Severidad | Directo/Transitivo | `range` | `fixAvailable` | `via` |
|---|---|---|---|---|---|
| `semver` | moderate | transitivo (`isDirect: false`) | `7.0.0 - 7.8.5` | `true` | Título: `node-semver has Regular Expression Denial of Service (ReDoS) in range parsing`; URL: `https://github.com/advisories/GHSA-rfgr-cjwv-66j6`; `severity: moderate`; `range: >=7.0.0 <7.8.6`; `cwe: ["CWE-400","CWE-770"]`; `cvss: {score: 6.2, vectorString: "CVSS:3.1/AV:L/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H"}` |

`/tmp/audit-analysis-svc.json` completo:

```json
{
  "auditReportVersion": 2,
  "vulnerabilities": {
    "semver": {
      "name": "semver",
      "severity": "moderate",
      "isDirect": false,
      "via": [
        {
          "source": 1253088,
          "name": "semver",
          "dependency": "semver",
          "title": "node-semver has Regular Expression Denial of Service (ReDoS) in range parsing",
          "url": "https://github.com/advisories/GHSA-rfgr-cjwv-66j6",
          "severity": "moderate",
          "cwe": [
            "CWE-400",
            "CWE-770"
          ],
          "cvss": {
            "score": 6.2,
            "vectorString": "CVSS:3.1/AV:L/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H"
          },
          "range": ">=7.0.0 <7.8.6"
        }
      ],
      "effects": [],
      "range": "7.0.0 - 7.8.5",
      "nodes": [
        "node_modules/semver"
      ],
      "fixAvailable": true
    }
  },
  "metadata": {
    "vulnerabilities": {
      "info": 0,
      "low": 0,
      "moderate": 1,
      "high": 0,
      "critical": 0,
      "total": 1
    },
    "dependencies": {
      "prod": 207,
      "dev": 186,
      "optional": 72,
      "peer": 40,
      "peerOptional": 0,
      "total": 415
    }
  }
}
```

```text
$ cd analysis-svc && npm ls exceljs unzipper semver --omit=dev
analysis-svc@1.0.0 /Users/eduardoviguera/orca/workspaces/cobro-detector/qa-seguridad-audit-next16/analysis-svc
├─┬ exceljs@4.4.0
│ └── unzipper@0.12.5
└─┬ fastify@5.12.8
  └── semver@7.8.4

exit=0
```

#### `api-svc`

```text
$ cd api-svc && npm audit --omit=dev
# npm audit report

semver  7.0.0 - 7.8.5
Severity: moderate
node-semver has Regular Expression Denial of Service (ReDoS) in range parsing - https://github.com/advisories/GHSA-rfgr-cjwv-66j6
fix available via `npm audit fix`
node_modules/semver

1 moderate severity vulnerability

To address all issues, run:
  npm audit fix
exit=1
```

| Paquete | Severidad | Directo/Transitivo | `range` | `fixAvailable` | `via` |
|---|---|---|---|---|---|
| `semver` | moderate | transitivo (`isDirect: false`) | `7.0.0 - 7.8.5` | `true` | Mismo advisory `GHSA-rfgr-cjwv-66j6`, `severity: moderate`, `range: >=7.0.0 <7.8.6`, `CVSS 6.2`, `CWE-400/770` |

`/tmp/audit-api-svc.json`:

```json
{
  "auditReportVersion": 2,
  "vulnerabilities": {
    "semver": {
      "name": "semver",
      "severity": "moderate",
      "isDirect": false,
      "via": [
        {
          "source": 1253088,
          "name": "semver",
          "dependency": "semver",
          "title": "node-semver has Regular Expression Denial of Service (ReDoS) in range parsing",
          "url": "https://github.com/advisories/GHSA-rfgr-cjwv-66j6",
          "severity": "moderate",
          "cwe": [
            "CWE-400",
            "CWE-770"
          ],
          "cvss": {
            "score": 6.2,
            "vectorString": "CVSS:3.1/AV:L/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H"
          },
          "range": ">=7.0.0 <7.8.6"
        }
      ],
      "effects": [],
      "range": "7.0.0 - 7.8.5",
      "nodes": [
        "node_modules/semver"
      ],
      "fixAvailable": true
    }
  },
  "metadata": {
    "vulnerabilities": {
      "info": 0,
      "low": 0,
      "moderate": 1,
      "high": 0,
      "critical": 0,
      "total": 1
    },
    "dependencies": {
      "prod": 90,
      "dev": 194,
      "optional": 72,
      "peer": 36,
      "peerOptional": 0,
      "total": 302
    }
  }
}
```

```text
$ cd api-svc && npm ls exceljs unzipper semver --omit=dev
api-svc@1.0.0 /Users/eduardoviguera/orca/workspaces/cobro-detector/qa-seguridad-audit-next16/api-svc
└─┬ fastify@5.12.8
  └── semver@7.8.4

exit=0
```

#### `payment-svc`

```text
$ cd payment-svc && npm audit --omit=dev
# npm audit report

semver  7.0.0 - 7.8.5
Severity: moderate
node-semver has Regular Expression Denial of Service (ReDoS) in range parsing - https://github.com/advisories/GHSA-rfgr-cjwv-66j6
fix available via `npm audit fix`
node_modules/semver

1 moderate severity vulnerability

To address all issues, run:
  npm audit fix
exit=1
```

| Paquete | Severidad | Directo/Transitivo | `range` | `fixAvailable` | `via` |
|---|---|---|---|---|---|
| `semver` | moderate | transitivo (`isDirect: false`) | `7.0.0 - 7.8.5` | `true` | Mismo advisory `GHSA-rfgr-cjwv-66j6`, `severity: moderate`, `range: >=7.0.0 <7.8.6`, `CVSS 6.2`, `CWE-400/770` |

`/tmp/audit-payment-svc.json`:

```json
{
  "auditReportVersion": 2,
  "vulnerabilities": {
    "semver": {
      "name": "semver",
      "severity": "moderate",
      "isDirect": false,
      "via": [
        {
          "source": 1253088,
          "name": "semver",
          "dependency": "semver",
          "title": "node-semver has Regular Expression Denial of Service (ReDoS) in range parsing",
          "url": "https://github.com/advisories/GHSA-rfgr-cjwv-66j6",
          "severity": "moderate",
          "cwe": [
            "CWE-400",
            "CWE-770"
          ],
          "cvss": {
            "score": 6.2,
            "vectorString": "CVSS:3.1/AV:L/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H"
          },
          "range": ">=7.0.0 <7.8.6"
        }
      ],
      "effects": [],
      "range": "7.0.0 - 7.8.5",
      "nodes": [
        "node_modules/semver"
      ],
      "fixAvailable": true
    }
  },
  "metadata": {
    "vulnerabilities": {
      "info": 0,
      "low": 0,
      "moderate": 1,
      "high": 0,
      "critical": 0,
      "total": 1
    },
    "dependencies": {
      "prod": 92,
      "dev": 194,
      "optional": 72,
      "peer": 36,
      "peerOptional": 0,
      "total": 304
    }
  }
}
```

```text
$ cd payment-svc && npm ls exceljs unzipper semver --omit=dev
payment-svc@1.0.0 /Users/eduardoviguera/orca/workspaces/cobro-detector/qa-seguridad-audit-next16/payment-svc
└─┬ fastify@5.12.8
  └── semver@7.8.4

exit=0
```

#### `notification-svc`

```text
$ cd notification-svc && npm audit --omit=dev
# npm audit report

semver  7.0.0 - 7.8.5
Severity: moderate
node-semver has Regular Expression Denial of Service (ReDoS) in range parsing - https://github.com/advisories/GHSA-rfgr-cjwv-66j6
fix available via `npm audit fix`
node_modules/semver

1 moderate severity vulnerability

To address all issues, run:
  npm audit fix
exit=1
```

| Paquete | Severidad | Directo/Transitivo | `range` | `fixAvailable` | `via` |
|---|---|---|---|---|---|
| `semver` | moderate | transitivo (`isDirect: false`) | `7.0.0 - 7.8.5` | `true` | Mismo advisory `GHSA-rfgr-cjwv-66j6`, `severity: moderate`, `range: >=7.0.0 <7.8.6`, `CVSS 6.2`, `CWE-400/770` |

`/tmp/audit-notification-svc.json`:

```json
{
  "auditReportVersion": 2,
  "vulnerabilities": {
    "semver": {
      "name": "semver",
      "severity": "moderate",
      "isDirect": false,
      "via": [
        {
          "source": 1253088,
          "name": "semver",
          "dependency": "semver",
          "title": "node-semver has Regular Expression Denial of Service (ReDoS) in range parsing",
          "url": "https://github.com/advisories/GHSA-rfgr-cjwv-66j6",
          "severity": "moderate",
          "cwe": [
            "CWE-400",
            "CWE-770"
          ],
          "cvss": {
            "score": 6.2,
            "vectorString": "CVSS:3.1/AV:L/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H"
          },
          "range": ">=7.0.0 <7.8.6"
        }
      ],
      "effects": [],
      "range": "7.0.0 - 7.8.5",
      "nodes": [
        "node_modules/semver"
      ],
      "fixAvailable": true
    }
  },
  "metadata": {
    "vulnerabilities": {
      "info": 0,
      "low": 0,
      "moderate": 1,
      "high": 0,
      "critical": 0,
      "total": 1
    },
    "dependencies": {
      "prod": 91,
      "dev": 194,
      "optional": 72,
      "peer": 36,
      "peerOptional": 0,
      "total": 303
    }
  }
}
```

```text
$ cd notification-svc && npm ls exceljs unzipper semver --omit=dev
notification-svc@1.0.0 /Users/eduardoviguera/orca/workspaces/cobro-detector/qa-seguridad-audit-next16/notification-svc
└─┬ fastify@5.12.8
  └── semver@7.8.4

exit=0
```

#### `admin-svc`

```text
$ cd admin-svc && npm audit --omit=dev
# npm audit report

semver  7.0.0 - 7.8.5
Severity: moderate
node-semver has Regular Expression Denial of Service (ReDoS) in range parsing - https://github.com/advisories/GHSA-rfgr-cjwv-66j6
fix available via `npm audit fix`
node_modules/semver

1 moderate severity vulnerability

To address all issues, run:
  npm audit fix
exit=1
```

| Paquete | Severidad | Directo/Transitivo | `range` | `fixAvailable` | `via` |
|---|---|---|---|---|---|
| `semver` | moderate | transitivo (`isDirect: false`) | `7.0.0 - 7.8.5` | `true` | Mismo advisory `GHSA-rfgr-cjwv-66j6`, `severity: moderate`, `range: >=7.0.0 <7.8.6`, `CVSS 6.2`, `CWE-400/770` |

`/tmp/audit-admin-svc.json`:

```json
{
  "auditReportVersion": 2,
  "vulnerabilities": {
    "semver": {
      "name": "semver",
      "severity": "moderate",
      "isDirect": false,
      "via": [
        {
          "source": 1253088,
          "name": "semver",
          "dependency": "semver",
          "title": "node-semver has Regular Expression Denial of Service (ReDoS) in range parsing",
          "url": "https://github.com/advisories/GHSA-rfgr-cjwv-66j6",
          "severity": "moderate",
          "cwe": [
            "CWE-400",
            "CWE-770"
          ],
          "cvss": {
            "score": 6.2,
            "vectorString": "CVSS:3.1/AV:L/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H"
          },
          "range": ">=7.0.0 <7.8.6"
        }
      ],
      "effects": [],
      "range": "7.0.0 - 7.8.5",
      "nodes": [
        "node_modules/semver"
      ],
      "fixAvailable": true
    }
  },
  "metadata": {
    "vulnerabilities": {
      "info": 0,
      "low": 0,
      "moderate": 1,
      "high": 0,
      "critical": 0,
      "total": 1
    },
    "dependencies": {
      "prod": 90,
      "dev": 194,
      "optional": 72,
      "peer": 36,
      "peerOptional": 0,
      "total": 302
    }
  }
}
```

```text
$ cd admin-svc && npm ls exceljs unzipper semver --omit=dev
admin-svc@1.0.0 /Users/eduardoviguera/orca/workspaces/cobro-detector/qa-seguridad-audit-next16/admin-svc
└─┬ fastify@5.12.8
  └── semver@7.8.4

exit=0
```

#### Root (`package.json` raíz, solo devDependency `supabase`)

```text
$ npm audit --omit=dev
found 0 vulnerabilities
exit=0
```

`/tmp/audit-root.json`:

```json
{
  "auditReportVersion": 2,
  "vulnerabilities": {},
  "metadata": {
    "vulnerabilities": {
      "info": 0,
      "low": 0,
      "moderate": 0,
      "high": 0,
      "critical": 0,
      "total": 0
    },
    "dependencies": {
      "prod": 1,
      "dev": 15,
      "optional": 8,
      "peer": 0,
      "peerOptional": 0,
      "total": 15
    }
  }
}
```

### 2.3 Versiones resueltas en `frontend/package-lock.json` (deps clave)

Comando exacto y salida cruda:

```text
$ node -e "const l=require('./frontend/package-lock.json'); for (const [k,v] of Object.entries(l.packages)) if (/(^|\/)node_modules\/(next|@next\/mdx|react|react-dom|@sentry\/nextjs|mercadopago|zod|eslint-config-next|@types\/react)$/.test(k)) console.log(k, v.version)"
node_modules/@next/mdx 16.5.1
node_modules/@sentry/nextjs 11.27.0
node_modules/@types/react 19.3.4
node_modules/eslint-config-next 16.5.1
node_modules/mercadopago 3.6.1
node_modules/next 16.5.1
node_modules/react 19.3.1
node_modules/react-dom 19.3.1
node_modules/zod 4.6.7
```

Otras versiones resueltas relevantes (mismo lockfile):

```text
next 16.5.1
@next/mdx 16.5.1
react 19.3.1
react-dom 19.3.1
@sentry/nextjs 11.27.0
mercadopago 3.6.1
zod 4.6.7
eslint-config-next 16.5.1
@types/react 19.3.4
next-themes 0.4.6
recharts 2.15.4
@radix-ui/react-tabs 1.2.1
@radix-ui/react-tooltip 1.4.1
@mdx-js/loader 3.1.1
@mdx-js/mdx 3.1.1
@mdx-js/react 3.1.1
@supabase/ssr 0.10.3
@supabase/supabase-js 2.105.4
tailwindcss 3.4.19
postcss 8.5.32
eslint 9.39.5
typescript 5.9.3
jest 30.5.2
ts-jest 29.4.9
@testing-library/react 16.3.3
@types/react-dom 19.3.0
sharp 0.35.6
```

`next@16.5.1` declara `engines {"node":">=20.9.0"}` y `optionalDependencies` con `"sharp":"^0.35.6"`:

```text
$ cd frontend && node -e "const p=require('./node_modules/next/package.json'); console.log('next',p.version,'engines',JSON.stringify(p.engines)); console.log('deps sharp',p.dependencies&&p.dependencies.sharp); console.log('optionalDeps',JSON.stringify(p.optionalDependencies||{}));"
next 16.5.1 engines {"node":">=20.9.0"}
deps sharp undefined
optionalDeps {"sharp":"^0.35.6","@next/swc-darwin-arm64":"16.5.1","@next/swc-darwin-x64":"16.5.1","@next/swc-linux-arm64-gnu":"16.5.1","@next/swc-linux-arm64-musl":"16.5.1","@next/swc-linux-x64-gnu":"16.5.1","@next/swc-linux-x64-musl":"16.5.1","@next/swc-win32-arm64-msvc":"16.5.1","@next/swc-win32-x64-msvc":"16.5.1"}
```

### 2.4 Contraste con la nota del 8-nov (`.opencode/todo.md`)

La nota **no existe en `origin/main`** (`git show origin/main:.opencode/todo.md` → `fatal: path '.opencode/todo.md' does not exist in 'origin/main'`). Solo existe en el checkout del owner: `/Users/eduardoviguera/orca/cobro-detector/.opencode/todo.md`, mtime `Nov 8 23:31`, leído sin modificar:

```text
# Fixes de npm audit — CobroDetector

Línea base (antes de cambios): analysis-svc 65 ✅, payment-svc 34 ✅, notification-svc 18✅/1❌ (health Redis), admin-svc 9✅/1❌ (health 503), api-svc sin script, frontend jest 37 ✅.

## Fase 1 — semver-safe ✅
- [x] `npm audit fix` en los 6 paquetes → 69 → 22 vulns de producción

## Fase 2 — migraciones breaking ✅ (backend) / ⏳ (frontend)
- [x] analysis-svc: zod 4.6.7, csv-parse 7.0.3, vitest 5.1.0, overrides uuid ^11.1.1 → 0 vulns
- [x] api-svc: zod 4.6.7 (sin cambios de código) → 0 vulns
- [x] payment-svc: zod 4.6.7, mercadopago 3.6.1, vitest 5.1.0 → 0 vulns
- [x] notification-svc: zod 4.6.7, vitest 5.1.0 → 0 vulns
- [x] admin-svc: zod ELIMINADO (dep muerta), vitest 5.1.0 → 0 vulns
- [ ] frontend: @sentry/nextjs 11.11.0, mercadopago 3.6.1, zod 4, overrides; Next 16 PENDIENTE DE DECISIÓN

## Fase 3 — verificación ✅ (backend)
- [x] tsc OK en los 5 servicios
- [x] tests idénticos a la línea base
- [x] audit --omit=dev = 0 en los 5 servicios
- [ ] Code review del diff completo
- [ ] frontend: jest 37 + tsc sin errores nuevos

## Hallazgos aparte
- [ ] Bug preexistente: `analysis-svc/src/infrastructure/adapters/parser.ts:84` — `import('exceljs')` en ESM expone `Workbook` en `.default`; toda lectura `.xlsx` falla en producción.
- [ ] Next.js 14.2.35 tiene vuln CRITICAL; solo se corrige en 16.3+ (migración mayor).
- [ ] Commits 781248b / dd197fa / c59703b (23:17–23:25) creados por otra sesión paralela en branch `feat/v2-analisis-evidencia`; arrastraron el estado del árbol.
- [ ] langchain/@langchain/groq se habían perdido en ese churn → reinstalados y verificados.
```

**Interpretación importante:** los números `65 / 34 / 18 / 9 / 37` de la "Línea base" son **conteos de tests** (lo delata `frontend jest 37 ✅`), no conteos de vulnerabilidades. Aun así, la nota está desactualizada en ambas lecturas.

| Afirmación del 8-nov | ¿Verdadera hoy (2026-12-25, `origin/main` `582c6d1`)? | Evidencia |
|---|---|---|
| "analysis-svc 65 ✅" tests | No: 163 passed, 5 skipped (13 files passed, 1 skipped) | `npm test` en `analysis-svc` @ `582c6d1`: `Test Files 13 passed \| 1 skipped (14)`, `Tests 163 passed \| 5 skipped (168)` (§2.6) |
| "payment-svc 34 ✅" tests | No: 98 passed (12 files) | `npm test` en `payment-svc` |
| "notification-svc 18✅/1❌" tests | No: 51 passed (9 files), 0 failed | `npm test` en `notification-svc` |
| "admin-svc 9✅/1❌" tests | No: 55 passed (9 files), 0 failed | `npm test` en `admin-svc` |
| "api-svc sin script" | No: tiene `test: vitest run` y 35 tests passed (7 files) | `api-svc/package.json` + `npm test` |
| "frontend jest 37 ✅" | No: 124 passed, 4 skipped (20 suites passed, 1 skipped) | `npm test` en `frontend` |
| "audit --omit=dev = 0 en los 5 servicios" | **No.** Los 5 servicios tienen 1 moderate (`semver@7.8.4` vía `fastify@5.12.8`, GHSA-rfgr-cjwv-66j6) | §2.2 |
| "frontend: ... Next 16 PENDIENTE DE DECISIÓN" | **No.** Next 16.5.1 + React 19.3.1 ya están en `origin/main` desde `07aa6b5` (2026-12-14) | `git show 07aa6b5` |
| "Next.js 14.2.35 tiene vuln CRITICAL; solo se corrige en 16.3+" | Cierto en su momento y consistente con OSV: 3 CRITICAL; dos se corrigen en 16.3.3 y una en 16.4.1 (y en 15.5.24 / 15.5.28) | §3 |
| "audit --omit=dev = 0 en los 5 servicios" (re-medido en el checkout del owner, rama `incubadora`) | Tampoco: `analysis-svc` 5 prod vulns, resto 3 cada uno (lockfiles más viejos) | Apéndice A |

### 2.5 Scripts npm por paquete (directo de `package.json`)

```text
$ node -e " ... imprime build/test/lint/typecheck:ci/test:e2e ..."
frontend           {"build":"next build","test":"jest","lint":"eslint .","typecheck:ci":"tsc --noEmit -p tsconfig.check.json","test:e2e":"playwright test"}
  all scripts: dev, build, start, lint, test, test:e2e, test:e2e:ui, typecheck, typecheck:ci, lighthouse
analysis-svc       {"build":"tsc","test":"vitest run","lint":"eslint src/","typecheck:ci":null,"test:e2e":null}
  all scripts: dev, dev:worker, start, start:worker, build, test, test:watch, lint, benchmark
api-svc             {"build":"tsc","test":"vitest run","lint":"eslint src/","typecheck:ci":null,"test:e2e":null}
  all scripts: build, start, dev, test, test:watch, lint
payment-svc        {"build":"tsc","test":"vitest run","lint":"eslint src/","typecheck:ci":null,"test:e2e":null}
  all scripts: dev, start, build, test, test:watch, lint
notification-svc   {"build":"tsc","test":"vitest run","lint":"eslint src/","typecheck:ci":null,"test:e2e":null}
  all scripts: dev, start, build, test, test:watch, lint
admin-svc          {"build":"tsc","test":"vitest run","lint":"eslint src/","typecheck:ci":null,"test:e2e":null}
  all scripts: dev, start, build, test, test:watch, lint
root                {"build":null,"test":null,"lint":null,"typecheck:ci":null,"test:e2e":null}
  all scripts: (none)
exit=0
```

Nota: la salida cruda del `npm run lint` en frontend hoy es `eslint .` (no `next lint`), exit 0, `✖ 52 problems (0 errors, 52 warnings)`, `0 errors and 3 warnings potentially fixable with the --fix option.`

### 2.6 Re-verificación de la matriz en `582c6d1`

`origin/main` avanzó de `32cc064` a `582c6d1` durante la tarea. Se actualizó el worktree y se repitieron las auditorías:

```text
$ git fetch origin
fetch_exit=0
$ git merge --ff-only origin/main
Updating 32cc064..582c6d1
Fast-forward
 .../adapters/parser.esm-interop.test.ts            | 102 +++++++++++++++++++++++
 .../src/infrastructure/adapters/parser.test.ts     |   6 +-
 analysis-svc/src/infrastructure/adapters/parser.ts |  23 ++++-
 3 files changed, 125 insertions(+), 6 deletions(-)
 create mode 100644 analysis-svc/src/infrastructure/adapters/parser.esm-interop.test.ts
merge_exit=0
$ git rev-parse HEAD
582c6d1fcc10413b8734a4ce19afe0458c1952ca
$ git log --oneline -3
582c6d1 fix(analysis-svc): resolver Workbook de exceljs para ESM nativo y test real (#30)
32cc064 feat(backend): 5 mejoras sostenibles en microservicios (observabilidad, paginación, hardening, métricas/caché) (#29)
db82511 feat(frontend): plan 5 mejoras sostenibles — a11y, responsive, perf, UX, componentes (#28)
$ git diff --name-only 32cc064 582c6d1 -- '*/package.json' '*/package-lock.json' package.json package-lock.json | wc -l
       0
```

Comandos y salida cruda de la re-verificación (mismos comandos exactos que §2.0):

```text
########## frontend ##########
TEXT_EXIT=1
JSON_EXIT=1
metadata.vulnerabilities {"info":0,"low":0,"moderate":0,"high":2,"critical":0,"total":2}
  exceljs high isDirect=true range=>=1.8.0 fixAvailable={"name":"exceljs","version":"1.7.0","isSemVerMajor":true}
  unzipper high isDirect=false range=<=0.12.4 fixAvailable={"name":"exceljs","version":"1.7.0","isSemVerMajor":true}
########## analysis-svc ##########
TEXT_EXIT=1
JSON_EXIT=1
metadata.vulnerabilities {"info":0,"low":0,"moderate":1,"high":0,"critical":0,"total":1}
  semver moderate isDirect=false range="7.0.0 - 7.8.5" fixAvailable=true
########## api-svc ##########
TEXT_EXIT=1
JSON_EXIT=1
metadata.vulnerabilities {"info":0,"low":0,"moderate":1,"high":0,"critical":0,"total":1}
  semver moderate isDirect=false range="7.0.0 - 7.8.5" fixAvailable=true
########## payment-svc ##########
TEXT_EXIT=1
JSON_EXIT=1
metadata.vulnerabilities {"info":0,"low":0,"moderate":1,"high":0,"critical":0,"total":1}
  semver moderate isDirect=false range="7.0.0 - 7.8.5" fixAvailable=true
########## notification-svc ##########
TEXT_EXIT=1
JSON_EXIT=1
metadata.vulnerabilities {"info":0,"low":0,"moderate":1,"high":0,"critical":0,"total":1}
  semver moderate isDirect=false range="7.0.0 - 7.8.5" fixAvailable=true
########## admin-svc ##########
TEXT_EXIT=1
JSON_EXIT=1
metadata.vulnerabilities {"info":0,"low":0,"moderate":1,"high":0,"critical":0,"total":1}
  semver moderate isDirect=false range="7.0.0 - 7.8.5" fixAvailable=true
########## root ##########
TEXT_EXIT=0
JSON_EXIT=0
metadata.vulnerabilities {"info":0,"low":0,"moderate":0,"high":0,"critical":0,"total":0}
=== compare with 32cc064 JSON (metadata.vulnerabilities) ===
frontend IDENTICAL {"info":0,"low":0,"moderate":0,"high":2,"critical":0,"total":2} => {"info":0,"low":0,"moderate":0,"high":2,"critical":0,"total":2}
analysis-svc IDENTICAL {"info":0,"low":0,"moderate":1,"high":0,"critical":0,"total":1} => {"info":0,"low":0,"moderate":1,"high":0,"critical":0,"total":1}
api-svc IDENTICAL {"info":0,"low":0,"moderate":1,"high":0,"critical":0,"total":1} => {"info":0,"low":0,"moderate":1,"high":0,"critical":0,"total":1}
payment-svc IDENTICAL {"info":0,"low":0,"moderate":1,"high":0,"critical":0,"total":1} => {"info":0,"low":0,"moderate":1,"high":0,"critical":0,"total":1}
notification-svc IDENTICAL {"info":0,"low":0,"moderate":1,"high":0,"critical":0,"total":1} => {"info":0,"low":0,"moderate":1,"high":0,"critical":0,"total":1}
admin-svc IDENTICAL {"info":0,"low":0,"moderate":1,"high":0,"critical":0,"total":1} => {"info":0,"low":0,"moderate":1,"high":0,"critical":0,"total":1}
root IDENTICAL {"info":0,"low":0,"moderate":0,"high":0,"critical":0,"total":0} => {"info":0,"low":0,"moderate":0,"high":0,"critical":0,"total":0}
```

Conclusión: la matriz no cambió en `582c6d1` (0 critical de producción; frontend 2 high; 5 servicios 1 moderate; root 0).

También se re-ejecutó `cd analysis-svc && npm ci && npm test` en `582c6d1`:

```text
$ cd analysis-svc && npm ci
ci_exit=0
added 348 packages, and audited 349 packages in 14s
2 vulnerabilities (1 moderate, 1 critical)

$ cd analysis-svc && npm test
> analysis-svc@1.0.0 test
> vitest run


 RUN  v5.1.0 /Users/eduardoviguera/orca/workspaces/cobro-detector/qa-seguridad-audit-next16/analysis-svc


 Test Files  13 passed | 1 skipped (14)
      Tests  163 passed | 5 skipped (168)
   Start at  13:28:34
   Duration  2.55s (import 48%, tests 38%, transform 13%, worker 1%)

test_exit=0
```

El baseline de `analysis-svc` en `582c6d1` es **13 test files passed, 1 skipped (14); 163 tests passed, 5 skipped (168)**, exit 0 (en `32cc064` era 12 passed / 1 skipped, 159 passed / 5 skipped).

---

## 3. Evaluación de la vulnerabilidad CRITICAL de Next 14.2.35

### 3.1 Versión realmente instalada

- **En este worktree (`origin/main` @ `582c6d1`):** `frontend/package-lock.json` resuelve **`next@16.5.1`** (no 14.2.35). `npm ls next react react-dom --omit=dev` muestra `next@16.5.1`, `react@19.3.1`, `react-dom@19.3.1`, exit 0.
- **Estado histórico en `origin/main` justo antes de la migración (`07aa6b5^` = `c0217943d6a7eced8f9af54a819c3acb2381e3ac`):** lockfile resolvía `next@14.2.35`, `react@18.3.1`, `react-dom@18.3.1`, `@types/react@18.3.28`, `@next/mdx@14.2.35`, `eslint-config-next@15.0.4`, `@sentry/nextjs@11.27.0`, `mercadopago@3.6.1`, `zod@4.6.7`; `sharp` NO estaba en el lock (`sharp NOT FOUND`).
- **En el checkout del owner (`incubadora` @ `b727965`):** `next@14.2.35` (mismo lock resuelve también `@next/mdx@16.2.6`, `@sentry/nextjs@10.78.0`, `eslint-config-next@14.2.35`, `react@18.3.1`, `@types/react@18.3.28`, `zod@3.25.76`, `mercadopago@2.0.15`).

### 3.2 Advisories CRITICAL que afectan a `next@14.2.35`

Consulta OSV exacta:

```sh
curl -s -X POST https://api.osv.dev/v1/query -H 'Content-Type: application/json' \
  -d '{"package":{"name":"next","ecosystem":"npm"},"version":"14.2.35"}' \
  > /tmp/osv-next-14.2.35.json; echo "exit=$?"
```

Salida: `exit=0`, archivo de 65.296 bytes, **26 advisories**:
- CRITICAL: 3
- HIGH: 9
- MODERATE: 12
- LOW: 2
- Total: 26

Misma consulta con `16.5.1`: `exit=0`, **0 advisories**.

Los **3 CRITICAL** son:

#### (a) GHSA-p293-qw3h-jr36 / CVE-2026-75604
- **Título:** `Next.js: Unauthenticated Remote Code Execution on windows-hosted servers`
- **Severidad:** CRITICAL
- **CVSS:** `CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:C/C:H/I:H/A:H` — score **9.0** (GitHub API; `epss: {percentage: 0.30478, percentile: 0.98304}`)
- **Rangos afectados / parcheados:** `>= 13.4.0, < 15.5.24` → primer parche `15.5.24`; `>= 16.0.0, < 16.3.3` → primer parche `16.3.3`
- **Detalle (OSV `details`):** *"A vulnerability in applications using Pages and App router without Cache Component can lead to remote code execution when the server is hosted on machines using a Windows filesystem. ... There is no known workaround for affected windows-hosted applications. You should upgrade immediately if your server is hosted on Windows."*
- **CWE:** `CWE-22`
- **Publicado:** `2026-09-08T20:51:40Z`

#### (b) GHSA-2xp9-vwfh-vxw4
- **Título:** `Next.js: Unauthenticated Remote Code Execution in Image Optimization API when AVIF files are used`
- **Severidad:** CRITICAL
- **CVSS:** OSV `CVSS:4.0/AV:N/AC:L/AT:P/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H` (GitHub API devuelve `cvss.score: null`, `vector_string: null`)
- **Rangos afectados / parcheados:** `>= 10.0.0, < 15.5.24` → primer parche `15.5.24`; `>= 16.0.0, < 16.3.3` → primer parche `16.3.3`
- **Detalle (OSV `details`):** *"A vulnerability in the underlying `libheif` library used by `sharp` which Next.js uses for image optimization can lead to remote code execution when AVIF files are optimized. Until a fix has propagated, optimization of AVIF files is disabled."*
- **CWE:** `CWE-1395` (referencia primaria `GHSA-g89c-p67h-r497` de libheif)
- **Publicado:** `2026-09-08T21:21:12Z`

#### (c) GHSA-2464-fhr4-w9xw
- **Título:** `Next.js: Unauthenticated Remote Code Execution in Image Optimization API when SVG files are used`
- **Severidad:** CRITICAL
- **CVSS:** OSV `CVSS:4.0/AV:N/AC:L/AT:P/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H` (GitHub API devuelve `cvss.score: null`, `vector_string: null`)
- **Rangos afectados / parcheados:** `>= 10.0.0, <= 15.5.27` → primer parche `15.5.28`; `>= 16.0.0, <= 16.4.0` → primer parche `16.4.1`
- **Detalle (OSV `details`):** *"A memory-related vulnerability has been discovered in an upstream library used for Image Optimization can lead to possible remote code execution when Next.js runs on glibc-based Linux. ... Ensure the version of `sharp` used by Next.js is greater than or equal to `0.35.5`. Fresh installs automatically get a fixed version of `sharp`."*
- **CWE:** `CWE-1395`
- **Publicado:** `2026-10-22T15:52:53Z`

Salida cruda de la GitHub Advisory API para los 3 IDs:

```text
$ curl -s -H 'Accept: application/vnd.github+json' https://api.github.com/advisories/GHSA-2xp9-vwfh-vxw4
{
  "ghsa_id": "GHSA-2xp9-vwfh-vxw4",
  "cve_id": null,
  "summary": "Next.js: Unauthenticated Remote Code Execution in Image Optimization API when AVIF files are used",
  "severity": "critical",
  "cvss": {
    "vector_string": null,
    "score": null
  },
  "vulnerabilities": [
    {
      "package": {
        "ecosystem": "npm",
        "name": "next"
      },
      "vulnerable_version_range": ">= 10.0.0, < 15.5.24",
      "first_patched_version": "15.5.24",
      "vulnerable_functions": []
    },
    {
      "package": {
        "ecosystem": "npm",
        "name": "next"
      },
      "vulnerable_version_range": ">= 16.0.0, < 16.3.3",
      "first_patched_version": "16.3.3",
      "vulnerable_functions": []
    }
  ],
  "published_at": "2026-09-08T21:21:12Z",
  "updated_at": "2026-09-08T21:21:13Z",
  "html_url": "https://github.com/advisories/GHSA-2xp9-vwfh-vxw4"
}

$ curl -s -H 'Accept: application/vnd.github+json' https://api.github.com/advisories/GHSA-2464-fhr4-w9xw
{
  "ghsa_id": "GHSA-2464-fhr4-w9xw",
  "cve_id": null,
  "summary": "Next.js: Unauthenticated Remote Code Execution in Image Optimization API when SVG files are used",
  "severity": "critical",
  "cvss": {
    "vector_string": null,
    "score": null
  },
  "vulnerabilities": [
    {
      "package": {
        "ecosystem": "npm",
        "name": "next"
      },
      "vulnerable_version_range": ">= 10.0.0, <= 15.5.27",
      "first_patched_version": "15.5.28",
      "vulnerable_functions": []
    },
    {
      "package": {
        "ecosystem": "npm",
        "name": "next"
      },
      "vulnerable_version_range": ">= 16.0.0, <= 16.4.0",
      "first_patched_version": "16.4.1",
      "vulnerable_functions": []
    }
  ],
  "published_at": "2026-10-22T15:52:53Z",
  "updated_at": "2026-10-22T15:52:56Z",
  "html_url": "https://github.com/advisories/GHSA-2464-fhr4-w9xw"
}

$ curl -s -H 'Accept: application/vnd.github+json' https://api.github.com/advisories/GHSA-p293-qw3h-jr36
{
  "ghsa_id": "GHSA-p293-qw3h-jr36",
  "cve_id": "CVE-2026-75604",
  "summary": "Next.js: Unauthenticated Remote Code Execution on windows-hosted servers",
  "severity": "critical",
  "cvss": {
    "vector_string": "CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:C/C:H/I:H/A:H",
    "score": 9
  },
  "epss": {
    "percentage": 0.30478,
    "percentile": 0.98304
  },
  "vulnerabilities": [
    {
      "package": {
        "ecosystem": "npm",
        "name": "next"
      },
      "vulnerable_version_range": ">= 13.4.0, < 15.5.24",
      "first_patched_version": "15.5.24",
      "vulnerable_functions": []
    },
    {
      "package": {
        "ecosystem": "npm",
        "name": "next"
      },
      "vulnerable_version_range": ">= 16.0.0, < 16.3.3",
      "first_patched_version": "16.3.3",
      "vulnerable_functions": []
    }
  ],
  "published_at": "2026-09-08T20:51:40Z",
  "updated_at": "2026-09-08T20:51:43Z",
  "html_url": "https://github.com/advisories/GHSA-p293-qw3h-jr36"
}
```

### 3.3 Auditoría cruda del lockfile Next 14.2.35

Se reconstruyó el estado de `origin/main` previo a la migración en `/tmp/next14-audit` (extraído con `git show 07aa6b5^:frontend/package.json` y `git show 07aa6b5^:frontend/package-lock.json`; sin tocar el repo) y se ejecutó:

```text
$ cd /tmp/next14-audit && npm audit --package-lock-only --omit=dev
# npm audit report

next  <=15.5.28
Severity: critical
Next.js self-hosted applications vulnerable to DoS via Image Optimizer remotePatterns configuration - https://github.com/advisories/GHSA-9g9p-9gw9-jx7f
Next.js HTTP request deserialization can lead to DoS when using insecure React Server Components - https://github.com/advisories/GHSA-h25m-26qc-wcjf
Next.js: HTTP request smuggling in rewrites - https://github.com/advisories/GHSA-ggv3-7p47-pfv8
Next.js: Unbounded next/image disk cache growth can exhaust storage - https://github.com/advisories/GHSA-3x4c-7xq6-9pq8
Next.js has a Denial of Service with Server Components - https://github.com/advisories/GHSA-q4gf-8mx6-v5v3
Next.js Vulnerable to Denial of Service with Server Components - https://github.com/advisories/GHSA-8h8q-6873-q5fj
Next.js's Middleware / Proxy redirects can be cache-poisoned - https://github.com/advisories/GHSA-3g8h-86w9-wvmq
Next.js vulnerable to cross-site scripting in App Router applications using CSP nonces - https://github.com/advisories/GHSA-ffhc-5mcf-pf4q
Next.js vulnerable to cache poisoning via collisions in React Server Component cache-busting - https://github.com/advisories/GHSA-vfv6-92ff-j949
Next.js has cross-site scripting in beforeInteractive scripts with untrusted input - https://github.com/advisories/GHSA-gx5p-jg67-6x7h
Next.js has a Denial of Service in the Image Optimization API - https://github.com/advisories/GHSA-h64f-5h5j-jqjh
Next.js vulnerable to server-side request forgery in applications using WebSocket upgrades - https://github.com/advisories/GHSA-c4j6-fc7j-m34r
Next.js vulnerable to cache poisoning in React Server Component responses - https://github.com/advisories/GHSA-wfc6-r584-vfw7
Next.js has a Middleware / Proxy bypass in Pages Router applications using i18n - https://github.com/advisories/GHSA-36qx-fr4f-26g5
Next.js: Denial of Service in App Router using Server Actions - https://github.com/advisories/GHSA-m99w-x7hq-7vfj
Next.js: Server-Side Request Forgery in Server Actions on custom servers - https://github.com/advisories/GHSA-89xv-2m56-2m9x
Next.js: Cache confusion of response bodies for requests with bodies - https://github.com/advisories/GHSA-68g3-v927-f742
Next.js: Cache confusion of response bodies for requests with bodies containing invalid UTF-8 byte sequences - https://github.com/advisories/GHSA-4633-3j49-mh5q
Next.js: Unbounded Server Action payload in Edge runtime - https://github.com/advisories/GHSA-4c39-4ccg-62r3
Next.js: Server-Side Request Forgery in rewrites via attacker-controlled destination hostname - https://github.com/advisories/GHSA-p9j2-gv94-2wf4
Next.js: Unauthenticated disclosure of internal Server Function endpoints - https://github.com/advisories/GHSA-955p-x3mx-jcvp
Next.js: Unauthenticated Remote Code Execution on windows-hosted servers - https://github.com/advisories/GHSA-p293-qw3h-jr36
Next.js: Unauthenticated Remote Code Execution in Image Optimization API when AVIF files are used - https://github.com/advisories/GHSA-2xp9-vwfh-vxw4
Next.js: Unauthenticated Remote Code Execution in Image Optimization API when SVG files are used - https://github.com/advisories/GHSA-2464-fhr4-w9xw
Next.js: Denial of Service in App Router using Server Actions - https://github.com/advisories/GHSA-p3m5-59mp-jv5r
Next.js: Cross-client response injection and disclosure in self-hosted Next.js applications forwarding fetched responses - https://github.com/advisories/GHSA-pc58-hwjq-p385
fix available via `npm audit fix --force`
Will install next@16.5.3, which is a breaking change
node_modules/next

unzipper  <=0.12.4
Severity: high
unzipper: Zip Slip Arbitrary File Write via Sibling-Prefix Path Validation Bypass - https://github.com/advisories/GHSA-2756-j7rr-9464
fix available via `npm audit fix --force`
Will install exceljs@1.7.0, which is a breaking change
node_modules/unzipper
  exceljs  >=1.8.0
  Depends on vulnerable versions of unzipper
  node_modules/exceljs

3 vulnerabilities (2 high, 1 critical)

To address all issues (including breaking changes), run:
  npm audit fix --force
exit=1
```

Resumen JSON (`/tmp/audit-next14.json`):
- `metadata.vulnerabilities`: `{"info":0,"low":0,"moderate":0,"high":2,"critical":1,"total":3}`
- `next`: `severity: critical`, `isDirect: true`, `range: <=15.5.28`, `fixAvailable: {"name":"next","version":"16.5.3","isSemVerMajor":true}`, 26 entradas en `via`.
- `exceljs`: `severity: high`, `isDirect: true`, `range: >=1.8.0`, `fixAvailable: {"name":"exceljs","version":"1.7.0","isSemVerMajor":true}`, `via: ["unzipper"]`.
- `unzipper`: `severity: high`, `isDirect: false`, `range: <=0.12.4`, `fixAvailable: {"name":"exceljs","version":"1.7.0","isSemVerMajor":true}`, `via: GHSA-2756-j7rr-9464` (`CVSS 8.1`).

Tabla completa de los 26 advisories de `next@14.2.35` (OSV):

| GHSA | Severidad | CVE/alias | Título | Introducido → parcheado (15.x / 16.x) |
|---|---|---|---|---|
| GHSA-2464-fhr4-w9xw | CRITICAL | — | Next.js: Unauthenticated Remote Code Execution in Image Optimization API when SVG files are used | 10.0.0; 16.0.0 → 15.5.28; 16.4.1 |
| GHSA-2xp9-vwfh-vxw4 | CRITICAL | — | Next.js: Unauthenticated Remote Code Execution in Image Optimization API when AVIF files are used | 10.0.0; 16.0.0 → 15.5.24; 16.3.3 |
| GHSA-36qx-fr4f-26g5 | HIGH | CVE-2026-44573 | Next.js has a Middleware / Proxy bypass in Pages Router applications using i18n | 12.2.0; 16.0.0 → 15.5.16; 16.2.5 |
| GHSA-3g8h-86w9-wvmq | LOW | CVE-2026-44572 | Next.js's Middleware / Proxy redirects can be cache-poisoned | 12.2.0; 16.0.0 → 15.5.16; 16.2.5 |
| GHSA-3x4c-7xq6-9pq8 | MODERATE | CVE-2026-27980 | Next.js: Unbounded next/image disk cache growth can exhaust storage | 16.0.0-beta.0; 10.0.0 → 16.1.7; 15.5.14 |
| GHSA-4633-3j49-mh5q | MODERATE | CVE-2026-64647 | Next.js: Cache confusion of response bodies for requests with bodies containing invalid UTF-8 byte sequences | 13.0.0; 16.0.0 → 15.5.21; 16.2.11 |
| GHSA-4c39-4ccg-62r3 | MODERATE | CVE-2026-64646 | Next.js: Unbounded Server Action payload in Edge runtime | 13.0.0; 16.0.0 → 15.5.21; 16.2.11 |
| GHSA-68g3-v927-f742 | MODERATE | CVE-2026-64648 | Next.js: Cache confusion of response bodies for requests with bodies | 13.0.0; 16.0.0 → 15.5.21; 16.2.11 |
| GHSA-89xv-2m56-2m9x | HIGH | CVE-2026-64649 | Next.js: Server-Side Request Forgery in Server Actions on custom servers | 14.1.1; 16.0.0 → 15.5.21; 16.2.11 |
| GHSA-8h8q-6873-q5fj | HIGH | — | Next.js Vulnerable to Denial of Service with Server Components | 13.0.0; 16.0.0 → 15.5.16; 16.2.5 |
| GHSA-955p-x3mx-jcvp | MODERATE | CVE-2026-64643 | Next.js: Unauthenticated disclosure of internal Server Function endpoints | 13.0.0; 16.0.0 → 15.5.21; 16.2.11 |
| GHSA-9g9p-9gw9-jx7f | MODERATE | CVE-2025-59471 | Next.js self-hosted applications vulnerable to DoS via Image Optimizer remotePatterns configuration | 10.0.0; 15.6.0-canary.0 → 15.5.10; 16.1.5 |
| GHSA-c4j6-fc7j-m34r | HIGH | CVE-2026-44578 | Next.js vulnerable to server-side request forgery in applications using WebSocket upgrades | 13.4.13; 16.0.0 → 15.5.16; 16.2.5 |
| GHSA-ffhc-5mcf-pf4q | MODERATE | CVE-2026-44581 | Next.js vulnerable to cross-site scripting in App Router applications using CSP nonces | 13.4.0; 16.0.0 → 15.5.16; 16.2.5 |
| GHSA-ggv3-7p47-pfv8 | MODERATE | CVE-2026-29057 | Next.js: HTTP request smuggling in rewrites | 16.0.0-beta.0; 9.5.0 → 16.1.7; 15.5.13 |
| GHSA-gx5p-jg67-6x7h | MODERATE | CVE-2026-44580 | Next.js has cross-site scripting in beforeInteractive scripts with untrusted input | 13.0.0; 16.0.0 → 15.5.16; 16.2.5 |
| GHSA-h25m-26qc-wcjf | HIGH | — | Next.js HTTP request deserialization can lead to DoS when using insecure React Server Components | 13.0.0; 15.1.1-canary.0; 15.2.0-canary.0; 15.3.0-canary.0; 15.4.0-canary.0; 15.5.1-canary.0; 15.6.0-canary.0; 16.0.0-beta.0; 16.1.0-canary.0 → 15.0.8; 15.1.12; 15.2.9; 15.3.9; 15.4.11; 15.5.10; 15.6.0-canary.61; 16.0.11; 16.1.5 |
| GHSA-h64f-5h5j-jqjh | MODERATE | CVE-2026-44577 | Next.js has a Denial of Service in the Image Optimization API | 10.0.0; 16.0.0 → 15.5.16; 16.2.5 |
| GHSA-m99w-x7hq-7vfj | HIGH | CVE-2026-64641 | Next.js: Denial of Service in App Router using Server Actions | 13.0.0; 16.0.0 → 15.5.21; 16.2.11 |
| GHSA-p293-qw3h-jr36 | CRITICAL | CVE-2026-75604 | Next.js: Unauthenticated Remote Code Execution on windows-hosted servers | 13.4.0; 16.0.0 → 15.5.24; 16.3.3 |
| GHSA-p3m5-59mp-jv5r | HIGH | CVE-2026-94482 | Next.js: Denial of Service in App Router using Server Actions | 13.0.0; 16.0.0 → 15.5.28; 16.4.1 |
| GHSA-p9j2-gv94-2wf4 | HIGH | CVE-2026-64645 | Next.js: Server-Side Request Forgery in rewrites via attacker-controlled destination hostname | 12.0.0; 16.0.0 → 15.5.21; 16.2.11 |
| GHSA-pc58-hwjq-p385 | MODERATE | CVE-2026-119348 | Next.js: Cross-client response injection and disclosure in self-hosted Next.js applications forwarding fetched responses | 16.0.0; 0 → 16.4.5; 15.5.29 |
| GHSA-q4gf-8mx6-v5v3 | HIGH | — | Next.js has a Denial of Service with Server Components | 13.0.0; 16.0.0-beta.0 → 15.5.15; 16.2.3 |
| GHSA-vfv6-92ff-j949 | LOW | CVE-2026-44582 | Next.js vulnerable to cache poisoning via collisions in React Server Component cache-busting | 13.4.6; 16.0.0 → 15.5.16; 16.2.5 |
| GHSA-wfc6-r584-vfw7 | MODERATE | CVE-2026-44576 | Next.js vulnerable to cache poisoning in React Server Component responses | 14.2.0; 16.0.0 → 15.5.16; 16.2.5 |

### 3.4 Exposición real en ESTE codebase

Evaluado sobre el código actual (idéntico en lo funcional al de `07aa6b5^` para los features afectados, salvo los 4 archivos de páginas ajustados a `params`/`searchParams` async):

| Feature que habilita el advisory | ¿Se usa en el código? | Evidencia (comando + salida) |
|---|---|---|
| `next/image` / `<Image>` (Image Optimization API) | **No.** | `grep -rn "next/image\|next/legacy/image" src e2e` → sin salida, `exit=1`; `grep -rn "<Image" src e2e` → sin salida, `exit=1`. `public/` solo contiene `cartola-ejemplo.csv`. Sí existe `next.config.js:108-110` `images: { remotePatterns }` (remotePatterns: `https://<supabase-host>/storage/v1/object/**` si `NEXT_PUBLIC_SUPABASE_URL` está seteado). `dangerouslyAllowSVG`, `qualities`, `localPatterns` no están configurados. |
| Server Actions (`'use server'`) | **No.** | `grep -rn "use server" src e2e` → sin salida. Los matches de `action={` en `src/app/(dashboard)/historial/page.tsx:265` y `src/app/(dashboard)/dashboard/page.tsx:392` son props React de `EmptyState` con `<Link>`, no Server Actions. |
| App Router / React Server Components | **Sí** (51 archivos en `src/app`, 47 con `'use client'`). | `find src/app -type f \| wc -l` → `51`; `grep -rl "'use client'" src \| wc -l` → `47`. No existe `src/pages/`. |
| Pages Router + i18n (`GHSA-36qx-fr4f-26g5`) | **No.** | `ls src/pages` → `No such file or directory`; `grep -n "i18n" next.config.js` → sin salida (imprimió `no i18n in next.config.js` por el fallback del script). |
| Middleware (`src/middleware.ts`) | **Sí**, en `frontend/src/middleware.ts:4` (`export async function middleware(request: NextRequest)`), matcher en líneas 56-67 (`/`, `/login`, `/dashboard/:path*`, `/analisis/:path*`, `/historial/:path*`, `/precios/:path*`, `/admin/:path*`, `/referidos/:path*`). | `git show acbe48f` la acotó; build Next 16 la ejecuta (la salida la rotula `ƒ Proxy (Middleware)`). |
| Server-hosted Windows (`GHSA-p293`) | **No** para producción Vercel (Linux). El host local es macOS (`darwin`). | `frontend/vercel.json` (`framework: nextjs`), deploy documentado en `frontend/AGENTS.md`; entorno de esta corrida `Platform: darwin`. |
| CSP con nonces (`GHSA-ffhc`) | **No**; usa `'unsafe-inline'`. | `frontend/next.config.js:119-177`: `scriptSrc = ["script-src 'self' 'unsafe-inline' https://*.posthog.com"]` / con `'unsafe-eval'` en dev. |
| Rewrites (`GHSA-ggv3`, `GHSA-p9j2`) | **No.** | `grep -n "rewrites\|redirects" next.config.js` → sin salida (`none`). |
| WebSocket upgrades (`GHSA-c4j6`) | **No** en el código. | `grep -rniE "websocket\|upgrade" src --include='*.ts' --include='*.tsx'` → sin salida. |
| Cache Components / `use cache` | **No.** | `grep -rn "'use cache'\|revalidate:" src` → sin salida; único `generateStaticParams` en `src/app/blog/[slug]/page.tsx:11`. |
| `sharp` en el lock de Next 14.2.35 | **No estaba** en el lockfile histórico (`sharp NOT FOUND`); en Next 16.5.1 se instala `sharp@0.35.6` como optionalDependency (`npm ls sharp --omit=dev` → `next@16.5.1 → sharp@0.35.6`). | §3.4 arriba y §2.3 |

### 3.5 Última versión publicada y versión mínima que corrige

```text
$ npm view next version
16.5.3
exit=0

$ npm view next@14 version | tail -3
next@14.2.34 '14.2.34'
next@14.2.35 '14.2.35'
# (14.2.35 es la última 14.x; dist-tag next-14 = 14.2.35)

$ npm view next@15 version | tail -3
next@15.5.28 '15.5.28'
next@15.5.29 '15.5.29'
next@15.5.31 '15.5.31'

$ npm view next@16 version | tail -3
next@16.5.1 '16.5.1'
next@16.5.2 '16.5.2'
next@16.5.3 '16.5.3'

$ npm view next dist-tags --json
{
  "next-11": "11.1.4",
  "next-12-2-6": "12.2.6",
  "next-14-1": "14.1.1",
  "next-13": "13.5.11",
  "next-12-3-2": "12.3.7",
  "beta": "16.0.0-beta.0",
  "next-14": "14.2.35",
  "next-15-3": "15.3.9",
  "next-15-2": "15.2.9",
  "next-15-0": "15.1.12",
  "next-15-0-0": "15.0.8",
  "preview": "16.5.0-preview.0",
  "rc": "16.5.0-rc.6",
  "backport": "15.5.31",
  "latest": "16.5.3",
  "canary": "16.6.0-canary.35"
}
```

- **Última `next` publicada hoy:** **16.5.3** (publicada `2026-12-17T05:48:56.883Z`; `16.5.1` fue publicada `2026-12-07T13:04:29.195Z`).
- **Mínimo que corrige cada CRITICAL:**
  - `GHSA-p293-qw3h-jr36` (CVE-2026-75604): **15.5.24** en 15.x / **16.3.3** en 16.x.
  - `GHSA-2xp9-vwfh-vxw4` (AVIF RCE): **15.5.24** en 15.x / **16.3.3** en 16.x.
  - `GHSA-2464-fhr4-w9xw` (SVG RCE): **15.5.28** en 15.x / **16.4.1** en 16.x.
  - Para cubrir las 26 advisories de `npm audit`: el audit indica `next <=15.5.28`, fix `next@16.5.3`; el dist-tag `backport` es `15.5.31`.
- **¿Existe parche 14.x?** **No.** `next-14` apunta a `14.2.35`, que es justamente la versión vulnerable; la rama 14.x está EOL y no tiene patch para estos advisories.
- **¿Existe parche 15.x?** **Sí:** 15.5.24/15.5.28/15.5.31 (el último backport publicado es 15.5.31).
- **¿Existe parche 16.x?** **Sí:** 16.3.3/16.4.1 y el `latest` actual es 16.5.3; `16.5.1` (instalada) ya tiene 0 advisories en OSV hoy.

### 3.6 Veredicto explícito

| Estado | ¿Explotable en producción hoy? | Por qué / evidencia |
|---|---|---|
| **HEAD actual `origin/main` (`582c6d1`, `next@16.5.1`)** | **No** (para las advisories de Next) | OSV `next@16.5.1` → 0 advisories; `npm audit --omit=dev` en `frontend` no reporta `next`; `next` package 16.5.1 trae `sharp@0.35.6` (>=0.35.5). Quedan vulnerabilidades ajenas a Next: `exceljs`/`unzipper` high (prod) y `cross-spawn` critical (dev-only). |
| **Estado Next 14.2.35 (`origin/main` `c021794` / checkout owner `incubadora` `b727965`)** | **Sí en riesgo; NO seguro para producción. Veredicto: mixto — las 3 CRITICAL no son todas explotables igual, pero el paquete es EOL con advisories CRITICAL de RCE y DoS aplicables.** | Detalle por advisory: (1) `GHSA-p293` Windows RCE: **no aplica** en Vercel/Linux (`darwin` local), pero sí en cualquier host Windows. (2) `GHSA-2464` SVG RCE: requiere SVG en el Image Optimizer; `dangerouslyAllowSVG` no está activado (default `false`) y no hay `next/image` en el código, por lo cual la exposición real es baja — pero el endpoint `/_next/image` existe y depende de la configuración de Vercel/Next. (3) `GHSA-2xp9` AVIF RCE: **spread: incierto**; depende de que el Image Optimizer sea alcanzable y procese AVIF; no hay `next/image` en el código, pero no se probó en vivo contra producción (ver §7). (4) Los HIGH de DoS/RSC (p. ej. `GHSA-h25m-26qc-wcjf`, `GHSA-q4gf-8mx6-v5v3`, `GHSA-8h8q-6873-q5fj`) sí aplican a cualquier App Router. Conclusión: **no se debe desplegar ni mantener 14.2.35**; la mitigación correcta es actualizar (ya hecho en `origin/main`). |

---

## 4. Plan de migración Next 14 → Next 16

### 4.1 Estado real: la migración YA ESTÁ HECHA en `origin/main`

`git log --oneline -8 -- frontend/package.json`:

```text
$ git log --oneline -8 -- frontend/package.json
820730d test(frontend): jest jsdom project + render tests for findings-explorer and claim-tracker
07aa6b5 chore(frontend): upgrade Next.js a 16.x (React 19, flat eslint config)
78512df feat(observability): PostHog opt-in, Sentry condicional y Lighthouse CI (#17)
2142fb3 fix(frontend): downgrade Next.js to 14.2.35 to match reverted visual code
a0652b9 chore: integrate pending worktree changes (visual improvements, DB, services)
1fbf018 chore(frontend): alinear @next/mdx con Next 14 y remover deps sin uso
53c643d chore: endurecer CI/arranque de servicios y habilitar build estricto de frontend
a3d4e1d feat: hardening storage/colas: envelope KEK y análisis de KMS/tooling de migraciones
```

`07aa6b5` hizo el salto **directo 14.2.35 → 16.5.1** (no pasó por 15.x), con estos cambios reales (numstat excluyendo `package-lock.json`):

```text
$ git show --numstat 07aa6b5 -- . ':!frontend/package-lock.json'
0	22	frontend/.eslintrc.json
1	1	frontend/e2e/analysis-async.spec.ts
3	2	frontend/e2e/helpers/api-auth.ts
2	2	frontend/e2e/seed.spec.ts
34	0	frontend/eslint.config.mjs
1	0	frontend/jest.setup.ts
1	0	frontend/next.config.js
12	12	frontend/package.json
0	3	frontend/scripts/notion-upload.ts
5	4	frontend/src/app/(dashboard)/historial/[id]/page.tsx
5	4	frontend/src/app/(dashboard)/historial/page.tsx
4	3	frontend/src/app/(dashboard)/pago/exitoso/page.tsx
3	2	frontend/src/app/(dashboard)/pago/fallido/page.tsx
```
(13 archivos, 71 inserciones / 55 borrados sin contar el lockfile; con `package-lock.json`: 14 archivos, 1806 inserciones / 664 borrados según `git show --stat 07aa6b5`.)

Cambios exactos en `frontend/package.json` de ese commit:

```diff
-    "lint": "next lint",
+    "lint": "eslint .",
-    "@next/mdx": "^14.2.35",
+    "@next/mdx": "^16.5.1",
-    "next": "^14.2.35",
+    "next": "^16.5.1",
-    "react": "^18",
-    "react-dom": "^18.3.1",
+    "react": "^19.3.1",
+    "react-dom": "^19.3.1",
-    "@types/react": "^18",
-    "@types/react-dom": "^18",
-    "@typescript-eslint/eslint-plugin": "^8.65.0",
-    "@typescript-eslint/parser": "^8.65.0",
+    "@types/react": "^19.3.4",
+    "@types/react-dom": "^19",
+    "@typescript-eslint/eslint-plugin": "^8.76.0",
+    "@typescript-eslint/parser": "^8.76.0",
-    "eslint": "^8",
-    "eslint-config-next": "^15.0.4",
+    "eslint": "^9",
+    "eslint-config-next": "^16.5.1",
-    "typescript": "^5"
+    "typescript": "^5.9.3"
```

Además, en `origin/main` hay commits posteriores de seguimiento: `4cac633 fix(ci): use npm run lint instead of npx next lint for frontend`, `acbe48f perf(frontend): scope middleware matcher, dynamic report imports, parallel admin queries`, `820730d` (jest jsdom + tests), `25b04ee docs(vault): update Next.js gotcha (16.5.1, vuln CRITICAL resolved)`.

### 4.2 Cambios incompatibles 14.2.35 → 16.5.1 verificados contra este código

| Área | Requisito Next 15/16 (fuente: `node_modules/next/dist/docs/app/guides/upgrading/version-15.md` y `version-16.md` bundleados en `next@16.5.1`) | Estado en este repo | Evidencia file:line / comando |
|---|---|---|---|
| **React 18 → 19** | Next 15 App Router exige `react`/`react-dom` >= 19; actualizar `@types/react`/`@types/react-dom` | **Hecho** | `frontend/package.json`: `"react": "^19.3.1"` (línea 50), `"react-dom": "^19.3.1"`, `"@types/react": "^19.3.4"`, `"@types/react-dom": "^19"`. Lock: react 19.3.1, react-dom 19.3.1, @types/react 19.3.4, @types/react-dom 19.3.0. `jest.config.js:25` fija `tsconfig: { jsx: 'react-jsx' }` para el proyecto `components`; `jest.setup.ts:1-23` mockea `react.cache()`. `npm test` exit 0 (124 passed, 4 skipped). |
| **Async Request APIs** (`params`, `searchParams`, `cookies()`, `headers()`, `draftMode()`) | Next 15 las volvió async con compat temporal; Next 16 elimina el acceso síncrono: "Starting with Next.js 16, synchronous access is fully removed" (`version-16.md` §Async Request APIs) | **Hecho en los 4 archivos que las usan además de `server.ts`** | Lista exhaustiva abajo (§4.3). `src/lib/supabase/server.ts:6` ya tiene `await cookies()`. |
| **`middleware.ts` → `proxy.ts`** | Next 16: "The `middleware` filename is deprecated, and has been renamed to `proxy`"; `proxy` corre en runtime Node.js y no soporta edge; si se quiere edge, mantener `middleware` | **Pendiente** (build warning) | `frontend/src/middleware.ts:4` `export async function middleware(request: NextRequest)`. Build Next 16 imprime: `⚠ The "middleware" file convention is deprecated. Please use "proxy" instead.` |
| **`next lint` eliminado / ESLint 9 flat config** | Next 16: "The `next lint` command has been removed. Use Biome or ESLint directly. `next build` no longer runs linting." `eslint-config-next@16` exige `eslint >=9.0.0` | **Hecho** | `frontend/package.json:9` `"lint": "eslint ."`; `frontend/eslint.config.mjs` (34 líneas, flat config con `nextVitals`, `nextTs`, `globalIgnores`); `.eslintrc.json` eliminado. `npx next lint` hoy da `Invalid project directory provided, no such directory: .../frontend/lint` (exit 1). `npm run lint` → exit 0, 52 warnings, 0 errores. |
| **Caching** (fetch no cacheado por defecto, route handlers GET no cacheados, client cache) | Next 15 cambió defaults (`fetch` no cachea por defecto, GET handlers no cacheados, client router cache ya no reutiliza segmentos de página) | **Sin impacto** | Búsqueda de `fetch(`, `cache:`, `next: {`, `revalidate:` en `frontend/src`: no hay `fetch` server-side con opciones de caché. Únicos `fetch`: `src/lib/analyzer.ts:493` (blob local), `src/infrastructure/adapters/storage/http-s3-storage.adapter.ts:33,42,50,59` (client), `src/infrastructure/http/client.ts:50` (client), `src/infrastructure/adapters/supabase-storage.ts:21` (client), y tests. `export const dynamic = 'force-dynamic'` en 5 route handlers: `src/app/api/storage/wrap-key/route.ts:7`, `upload-url/route.ts:14`, `object/route.ts:12`, `download-url/route.ts:13`, `src/app/api/csp-report/route.ts:4`. No hay `revalidate` ni `use cache`. |
| **`next.config.js`: `experimental.serverActions.bodySizeLimit`** | Sigue existiendo en `16.5.1` (`config-shared.d.ts:1247` `serverActions?: { bodySizeLimit?: SizeLimit; ... }`; schema `config-schema.js:267`). Build lo lista bajo "Experiments (use with caution): · serverActions" | **Hecho/ok** | `frontend/next.config.js:111-114` `experimental: { serverActions: { bodySizeLimit: '10mb' }, ... }`. |
| **`next.config.js`: `experimental.instrumentationHook`** | Eliminado: Next 16 lo rechaza como clave desconocida y avisa que `instrumentation.js` está disponible por defecto | **Pendiente** (build warning) | `frontend/next.config.js:115-116` (comentario "Next 14 requiere el flag..." + `instrumentationHook: true`). Build: `⚠ experimental.instrumentationHook is no longer needed...` y `⚠ Invalid next.config.js options detected: ⚠ Unrecognized key(s) in object: 'instrumentationHook' at "experimental"`. `frontend/src/instrumentation.ts:1-21` existe y usa `@sentry/nextjs`; no se necesita el flag. |
| **`next.config.js`: `images.remotePatterns`, `headers()`, `pageExtensions`, `distDir`, `typescript.ignoreBuildErrors=false`** | Siguen soportados en 16.5.1 | **Hecho/ok** | `next.config.js:84-94` (remotePatterns desde `NEXT_PUBLIC_SUPABASE_URL`), `:96` pageExtensions, `:99` distDir, `:106` ignoreBuildErrors false, `:108-110` images, `:119-177` headers. `npm run typecheck:ci` exit 0 y `next build` exit 0. |
| **MDX vía `@next/mdx`** | `@next/mdx@16.5.1` declara peers `@mdx-js/react >=0.15.0` y `@mdx-js/loader >=0.15.0`; `@mdx-js/loader@3.1.1` declara peer `webpack >=5` (mientras Next 16 usa Turbopack por defecto) | **Config presente pero NO ejercitada** | `frontend/next.config.js:3-5` `require('@next/mdx')({ extension: /\.mdx?$/ })`; `frontend/mdx-components.tsx` existe. Pero no hay páginas `.mdx`/`.md` en `src/app`: `find src/app -type f` solo muestra `.ts/.tsx`, y los 4 `.mdx` de `frontend/src/content/blog/*.mdx` los lee `frontend/src/lib/blog.ts:21-37` con `gray-matter` como texto (no los compila `@next/mdx`). `grep -rn "mdx" frontend/src` solo devuelve `blog.ts:21,26`. En `07aa6b5^` el lockfile resolvía `@next/mdx@14.2.35` (coherente); en `origin/main` resuelve `16.5.1`. En el checkout del owner (`incubadora`) package.json tiene `@next/mdx ^16.2.6` con `next@14.2.35` (mix de majors). |
| **Turbopack por defecto** | Next 16 usa Turbopack en `next dev` y `next build` | **Hecho/ok** | Build output: `▲ Next.js 16.5.1 (Turbopack)`, `✓ Compiled successfully in 15.4s`. No hay `webpack` config en `next.config.js` (grep sin salida) ni `experimental.turbo`. |
| **Node >= 20.9** | Next 16: `engines {"node":">=20.9.0"}` | **Hecho/ok** | `node -v` → `v24.21.0`; `next/package.json` engines `{"node":">=20.9.0"}`; `frontend/package.json` no declara `engines`. |
| **`next/legacy/image` deprecado** | Next 16 lo depreca | **No usado** | `grep -rn "next/legacy/image" src e2e` → sin salida. |
| **AMP** | Removido en Next 16 | **No usado** | `grep -rnE "\bamp\b" next.config.js` → sin salida; no hay `useAmp` en `src`. |
| **`images.qualities` default `[75]` / `localPatterns` / `dangerouslyAllowLocalIP` / `maximumRedirects`** | Next 16: `qualities` default `[75]` es required (docs `image.md:710-722`); `localPatterns` / `dangerouslyAllowLocalIP` agregados | **No aplica hoy** | `next.config.js` no usa `next/image` (grep sin salida) ni estas claves (`grep -nE "dangerouslyAllowSVG\|qualities\|localPatterns\|maximumRedirects" next.config.js` → sin salida). Si se empieza a usar `next/image`, revisar `qualities`/`localPatterns`. |
| **`sharp`** | Next 16 declara `sharp ^0.35.6` como optionalDependency; el advisory SVG recomienda >=0.35.5 | **Hecho/ok** | `cd frontend && npm ls sharp --omit=dev` → `next@16.5.1 → sharp@0.35.6`. En el lock de 14.2.35 `sharp` no existía. |
| **`next build` reescribe `tsconfig.json`** | Next 16: "mandatory changes: `jsx` was set to `react-jsx`", agregó `target: ES2017` y `.next/types/**/*.ts` | **Pendiente / genera dirty tree** | Al correr `npm run build` con `NEXT_DIST_DIR=.next-build`, Next modificó `frontend/tsconfig.json` (línea 17 `jsx: "preserve"` → `react-jsx`, agregó `target: "ES2017"` y dos includes `.next-build/...`). Se restauró con `git checkout -- frontend/tsconfig.json`. |
| **`middleware` runtime** | `proxy` siempre Node.js runtime; `edge` no soportado en `proxy` (docs `version-16.md` §middleware to proxy) | **A tener en cuenta al migrar** | `src/middleware.ts` hoy no declara `runtime` (Edge por defecto). Al renombrar a `proxy.ts` pasará a Node.js; el uso es `@supabase/ssr` `createServerClient` + `NextResponse` (compatible Node). Hay que re-verificar auth redirects en e2e. |

### 4.3 Lista exhaustiva de usos de Request APIs en `frontend/src`

Comando y salida cruda (búsqueda completa):

```text
$ cd frontend && grep -rnE "\bparams\b|\bsearchParams\b|cookies\(\)|headers\(\)|draftMode\(\)" src/app --include='*.ts' --include='*.tsx'
src/app/blog/[slug]/page.tsx:8:  params: Promise<{ slug: string }>
src/app/blog/[slug]/page.tsx:16:export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
src/app/blog/[slug]/page.tsx:17:  const { slug } = await params
src/app/blog/[slug]/page.tsx:37:export default async function BlogPostPage({ params }: PageProps) {
src/app/blog/[slug]/page.tsx:38:  const { slug } = await params
src/app/api/storage/object/route.ts:19:  const validation = validateOwnedStoragePath(guard.userId, url.searchParams.get('path'))
src/app/(auth)/auth/callback/route.ts:8:  const code = url.searchParams.get('code')
src/app/(auth)/auth/callback/route.ts:9:  const type = url.searchParams.get('type')
src/app/(auth)/auth/callback/route.ts:10:  const next = safeNextPath(url.searchParams.get('next'))
src/app/(auth)/auth/callback/route.ts:13:  const authError = url.searchParams.get('error_code') ?? url.searchParams.get('error')
src/app/(auth)/auth/callback/route.ts:16:    target.searchParams.set('error', authError)
src/app/(auth)/auth/callback/route.ts:29:    target.searchParams.set('error', 'auth_callback')
src/app/(auth)/auth/callback/route.ts:37:    target.searchParams.set('reset', '1')
src/app/(auth)/login/page.tsx:88:  const searchParams = useSearchParams()
src/app/(auth)/login/page.tsx:106:    if (searchParams?.get('reset') === '1') {
src/app/(auth)/login/page.tsx:110:    if (searchParams?.get('mode') === 'signup') {
src/app/(auth)/login/page.tsx:113:    const callbackError = searchParams?.get('error')
src/app/(auth)/login/page.tsx:117:  }, [searchParams])
src/app/(dashboard)/historial/filter-bar.tsx:18:  const params = new URLSearchParams()
src/app/(dashboard)/historial/filter-bar.tsx:19:  if (value !== 'todas') params.set('periodo', value)
src/app/(dashboard)/historial/filter-bar.tsx:20:  if (q) params.set('q', q)
src/app/(dashboard)/historial/filter-bar.tsx:21:  const query = params.toString()
src/app/(dashboard)/historial/[id]/page.tsx:37:  params: Promise<{ id: string }>
src/app/(dashboard)/historial/[id]/page.tsx:42:export default async function AnalysisDetailPage({ params }: Props) {
src/app/(dashboard)/historial/[id]/page.tsx:43:  const { id } = await params
src/app/(dashboard)/historial/page.tsx:117:  searchParams: Promise<{ periodo?: string; q?: string; page?: string }>
src/app/(dashboard)/historial/page.tsx:122:export default async function HistorialPage({ searchParams }: Props) {
src/app/(dashboard)/historial/page.tsx:123:  const sp = await searchParams
src/app/(dashboard)/historial/page.tsx:156:    const params = new URLSearchParams()
src/app/(dashboard)/historial/page.tsx:158:  if (values.periodo && values.periodo !== 'todas') params.set('periodo', values.periodo)
src/app/(dashboard)/historial/page.tsx:159:  if (values.q) params.set('q', values.q)
src/app/(dashboard)/historial/page.tsx:160:  if (values.page && values.page !== '1') params.set('page', values.page)
src/app/(dashboard)/historial/page.tsx:161:  const query = params.toString()
src/app/(dashboard)/pago/exitoso/page.tsx:10:  searchParams: Promise<{ order?: string; pending?: string }>
src/app/(dashboard)/pago/exitoso/page.tsx:15:export default async function PagoExitosoPage({ searchParams }: Props) {
src/app/(dashboard)/pago/exitoso/page.tsx:16:  const sp = await searchParams
src/app/(dashboard)/pago/fallido/page.tsx:6:  searchParams: Promise<{ order?: string }>
src/app/(dashboard)/pago/fallido/page.tsx:11:export default async function PagoFallidoPage({ searchParams }: Props) {
src/app/(dashboard)/analisis/page.tsx:72:  const searchParams = useSearchParams()
src/app/(dashboard)/analisis/page.tsx:73:  const planFromUrl = searchParams?.get('plan') ?? null
```

Conteo por archivo (`grep -rcE ... | grep -v ':0$'`):

```text
src/app/blog/[slug]/page.tsx:5
src/app/api/storage/object/route.ts:1
src/app/(auth)/auth/callback/route.ts:7
src/app/(auth)/login/page.tsx:5
src/app/(dashboard)/historial/filter-bar.tsx:4
src/app/(dashboard)/historial/[id]/page.tsx:3
src/app/(dashboard)/historial/page.tsx:8
src/app/(dashboard)/pago/exitoso/page.tsx:3
src/app/(dashboard)/pago/fallido/page.tsx:3
src/app/(dashboard)/analisis/page.tsx:2
src/lib/supabase/server.ts:1
```

Clasificación de los que son **Request APIs de servidor** (los que importan para Next 16):

| Archivo:línea | API | Estado |
|---|---|---|
| `frontend/src/app/blog/[slug]/page.tsx:8,16-17,37-38` | `params: Promise<{slug}>` + `await params` en `generateMetadata` y `BlogPostPage` | Async, ok |
| `frontend/src/app/(dashboard)/historial/[id]/page.tsx:37,42-43` | `params: Promise<{id}>` + `await params` | Async, ok |
| `frontend/src/app/(dashboard)/historial/page.tsx:117,122-123` | `searchParams: Promise<...>` + `await searchParams` | Async, ok |
| `frontend/src/app/(dashboard)/pago/exitoso/page.tsx:10,15-16` | `searchParams: Promise<...>` + `await searchParams` | Async, ok |
| `frontend/src/app/(dashboard)/pago/fallido/page.tsx:6,11` | `searchParams: Promise<{order?: string}>` (param `_searchParams` no usado) | Tipado async; no se accede al valor |
| `frontend/src/lib/supabase/server.ts:6` | `await cookies()` (import `next/headers` en línea 3) | Async, ok |

Otros matches **no** son Request APIs de servidor: `URLSearchParams` en `historial/filter-bar.tsx:18-21` y `historial/page.tsx:156-161`; `useSearchParams()` (hook cliente) en `login/page.tsx:88` y `analisis/page.tsx:72`; `url.searchParams` de `Request` en `api/storage/object/route.ts:19` y `auth/callback/route.ts:8-37`. No hay usos de `headers()` ni `draftMode()` (`grep -rnE "\bcookies\(|\bheaders\(|\bdraftMode\(" src` devuelve solo `src/lib/supabase/server.ts:6:  const cookieStore = await cookies()`).

Route handlers (`export async function`): todos reciben `Request` y ninguno usa `params` de contexto:
```text
src/app/api/storage/wrap-key/route.ts:17:export async function POST(request: Request): Promise<NextResponse> {
src/app/api/storage/upload-url/route.ts:19:export async function POST(request: Request) {
src/app/api/storage/object/route.ts:14:export async function DELETE(request: Request) {
src/app/api/storage/download-url/route.ts:17:export async function POST(request: Request) {
src/app/api/csp-report/route.ts:11:export async function POST(request: Request): Promise<NextResponse> {
src/app/(auth)/auth/callback/route.ts:6:export async function GET(request: Request) {
```

### 4.4 Peer dependencies de terceros en frontend

Se consultó `npm view <pkg>@<ver> peerDependencies --json` con las versiones resueltas en `frontend/package-lock.json`:

```text
$ npm view @sentry/nextjs@11.27.0 peerDependencies --json
{
  "next": "^14.0 || ^15.0.0-rc.0 || ^16.0.0-0",
  "@sentry/bun": "11.27.0",
  "@sentry/deno": "11.27.0"
}

$ npm view mercadopago@3.6.1 peerDependencies --json
(empty output)

$ npm view zod@4.6.7 peerDependencies --json
(empty output)

$ npm view next-themes@0.4.6 peerDependencies --json
{
  "react": "^16.8 || ^17 || ^18 || ^19 || ^19.0.0-rc",
  "react-dom": "^16.8 || ^17 || ^18 || ^19 || ^19.0.0-rc"
}

$ npm view recharts@2.15.4 peerDependencies --json
{
  "react": "^16.0.0 || ^17.0.0 || ^18.0.0 || ^19.0.0",
  "react-dom": "^16.0.0 || ^17.0.0 || ^18.0.0 || ^19.0.0"
}

$ npm view @radix-ui/react-tabs@1.2.1 peerDependencies --json
{
  "react": "^16.8 || ^17 || ^18 || ^19 || ^19.0.0-rc",
  "react-dom": "^16.8 || ^17 || ^18 || ^19 || ^19.0.0-rc",
  "@types/react": "*",
  "@types/react-dom": "*"
}

$ npm view @radix-ui/react-tooltip@1.4.1 peerDependencies --json
{
  "react": "^16.8 || ^17 || ^18 || ^19 || ^19.0.0-rc",
  "react-dom": "^16.8 || ^17 || ^18 || ^19 || ^19.0.0-rc",
  "@types/react": "*",
  "@types/react-dom": "*"
}

$ npm view @mdx-js/loader@3.1.1 peerDependencies --json
{
  "webpack": ">=5"
}

$ npm view @mdx-js/react@3.1.1 peerDependencies --json
{
  "@types/react": ">=16",
  "react": ">=16"
}

$ npm view @supabase/ssr@0.10.3 peerDependencies --json
{
  "@supabase/supabase-js": "^2.105.3"
}

$ npm view tailwindcss@3.4.19 peerDependencies --json
(empty output)

$ npm view @next/mdx@16.5.1 peerDependencies --json
{
  "@mdx-js/react": ">=0.15.0",
  "@mdx-js/loader": ">=0.15.0"
}

$ npm view eslint-config-next@16.5.1 peerDependencies --json
{
  "eslint": ">=9.0.0",
  "typescript": ">=4.8.4 <6.1.0"
}

$ npm view @testing-library/react@16.3.3 peerDependencies --json
{
  "react": "^18.0.0 || ^19.0.0",
  "react-dom": "^18.0.0 || ^19.0.0",
  "@types/react": "^18.0.0 || ^19.0.0",
  "@types/react-dom": "^18.0.0 || ^19.0.0",
  "@testing-library/dom": "^10.0.0"
}

$ npm view next@16.5.1 peerDependencies --json
{
  "sass": "^1.3.0",
  "react": "^18.2.0 || 19.0.0-rc-de68d2f4-20241204 || ^19.0.0",
  "react-dom": "^18.2.0 || 19.0.0-rc-de68d2f4-20241204 || ^19.0.0",
  "@playwright/test": "^1.51.1",
  "@opentelemetry/api": "^1.1.0",
  "babel-plugin-react-compiler": "*"
}
```

Resultado: **todas las dependencias del frontend son compatibles con Next 16.5.1 + React 19.3.1**; la única incompatibilidad conceptual es `@mdx-js/loader@3.1.1` con peer `webpack >=5` bajo Turbopack (no se ejercita porque no hay páginas MDX). `@sentry/nextjs@11.27.0` soporta `next ^16.0.0-0`; en el checkout del owner (`incubadora`) hay `@sentry/nextjs@10.78.0` y `@next/mdx@16.2.6`, que son versiones distintas a las de `origin/main`.

`npm ls --depth=0` exit 0; la única salida con "UNMET" son `UNMET OPTIONAL DEPENDENCY` normales de zod (`@standard-schema/spec`, `ajv`, `joi`, etc.), no errores de peer deps.

### 4.5 Plan por pasos

#### Parte A — Migración ejecutada (ya en `origin/main`, commit `07aa6b5` + seguimientos)

| Paso | Cambio exacto | Archivos/líneas | Diff real | Gates ejecutados hoy (exit code) | Riesgo | Rollback |
|---|---|---|---|---|---|---|
| A1 | `next ^14.2.35 → ^16.5.1`, `@next/mdx ^14.2.35 → ^16.5.1`, `react ^18 → ^19.3.1`, `react-dom ^18.3.1 → ^19.3.1`, `@types/react ^18 → ^19.3.4`, `@types/react-dom ^18 → ^19`, `eslint ^8 → ^9`, `eslint-config-next ^15.0.4 → ^16.5.1`, `typescript ^5 → ^5.9.3`, `@typescript-eslint/* ^8.65.0 → ^8.76.0`, `lint: next lint → eslint .` | `frontend/package.json` (12+/12-) + `frontend/package-lock.json` | 14 archivos, +1806/-664 con lockfile (71+/55- sin lockfile) | `npm ci` exit 0; `npm run typecheck:ci` exit 0; `npm test` exit 0 (20 suites/124 tests passed, 1 suite/4 skipped); `npm run lint` exit 0 (52 warnings, 0 errores); `npm run build` exit 0 (Next 16.5.1 Turbopack, 21 páginas generadas); `npm run test:e2e` **no ejecutado** (ver §7) | Medio (major upgrade) | `git revert 07aa6b5` (y commits 4cac633/acbe48f/820730d si se revierte todo) o rollback instantáneo de Vercel del deployment anterior |
| A2 | Reemplazar `.eslintrc.json` por flat config `eslint.config.mjs` (34 líneas) | `frontend/.eslintrc.json` (-22), `frontend/eslint.config.mjs` (+34) | 2 archivos | `npm run lint` exit 0 | Bajo | `git revert 07aa6b5` |
| A3 | `params`/`searchParams` a `Promise` + `await` en 4 páginas | `historial/[id]/page.tsx` (5+/4-), `historial/page.tsx` (5+/4-), `pago/exitoso/page.tsx` (4+/3-), `pago/fallido/page.tsx` (3+/2-) | 4 archivos, 17+/13- | `typecheck:ci` exit 0; `next build` exit 0 | Bajo | `git revert 07aa6b5` |
| A4 | Ajustes de lint/tests en `jest.setup.ts` (+1 línea disable), `e2e/*`, `scripts/notion-upload.ts`; `next.config.js` (+1 línea eslint-disable) | ver numstat §4.1 | 5 archivos, 7+/8- | `npm test` exit 0; `npm run lint` exit 0 | Bajo | `git revert 07aa6b5` |
| A5 | Seguimiento CI: usar `npm run lint` en vez de `npx next lint`; acotar matcher de middleware; tests jsdom | `4cac633`, `acbe48f`, `820730d` | ver `git show --stat` | Gates actuales (arriba) | Bajo | `git revert <commit>` |

**¿Se puede hacer sin tocar producción?** Sí: ya está en `origin/main` como commit integrado; los pasos pendientes (Parte B) se pueden preparar en un PR y probar localmente; el CTO decide merge/deploy. `ux-frontend` es dueño de `frontend/`; `qa-seguridad` pre-revisa y escribe el plan.

#### Parte B — Trabajo pendiente recomendado (pequeños PRs, en orden de prioridad)

| # | Paso | Cambio exacto en package.json | Cambio exacto de código | Diff estimado | Gates a correr | Riesgo / rollback | Dueño sugerido |
|---|---|---|---|---|---|---|---|
| B1 | Quitar `experimental.instrumentationHook` | ninguno | `frontend/next.config.js`: eliminar líneas 115-116 (`// Next 14 requiere el flag...` y `instrumentationHook: true,`). Dejar `experimental.serverActions.bodySizeLimit` (`:111-114`). `frontend/src/instrumentation.ts` sigue ejecutándose por default en Next 16. | 1 archivo, -2 líneas | `cd frontend && npm ci && npm run typecheck:ci && npm test && npm run build`; verificar que desaparecen los warnings `experimental.instrumentationHook is no longer needed` y `Unrecognized key(s) in object: 'instrumentationHook'` | Muy bajo. Rollback: revert commit. | ux-frontend |
| B2 | Migrar `middleware` → `proxy` | ninguno | `git mv frontend/src/middleware.ts frontend/src/proxy.ts`; en línea 4 `export async function middleware(` → `export async function proxy(`. No declarar `runtime` (proxy siempre Node.js; docs `version-16.md` §middleware to proxy). Revisar que `request.cookies`, `NextResponse.next({request})`, `redirect` funcionen igual en runtime Node. | 1 archivo renombrado, 1 línea | `typecheck:ci`, `npm test`, `npm run build` (debe desaparecer `The "middleware" file convention is deprecated`), y e2e de auth (`e2e/accessibility.spec.ts`, `e2e/flow.spec.ts`, etc.) con Supabase local. | Bajo-Medio (cambia Edge → Node runtime; comportamiento funcional idéntico, pero hay que probar auth). Rollback: revert commit. | ux-frontend + qa-seguridad |
| B3 | Commitear los cambios que Next 16 exige en `tsconfig.json` | ninguno | `frontend/tsconfig.json`: `"jsx": "preserve"` → `"jsx": "react-jsx"` (línea 17) y agregar `"target": "ES2017"` (Next lo indica como mandatory/suggested). No commitear includes `.next-build` (son por `NEXT_DIST_DIR` de pruebas). | 1 archivo, ~2-5 líneas | `typecheck:ci`, `npm test`, `npm run build`, y `git status --short` vacío después del build. | Muy bajo. Rollback: revert commit. | ux-frontend |
| B4 | Subir `semver` en los 5 servicios | ninguno si se usa `npm audit fix` (solo lockfiles) | `cd <svc> && npm audit fix` → actualiza `semver` 7.8.4 → 7.8.6 (transitivo de `fastify@5.12.8`). Verificar con `npm ls semver --omit=dev` y `npm audit --omit=dev` = 0. | 5 × `package-lock.json` (1 dep transitiva cada uno) | En cada servicio: `npm ci && npm run build && npm test`; baseline actual: analysis 163 pass/5 skip (@582c6d1), api 35, payment 98, notification 51, admin 55 (todos exit 0). | Bajo. Rollback: `git checkout -- package-lock.json`. | qa-seguridad / backend |
| B5 | Mitigar `exceljs`/`unzipper` high en frontend | opcional: agregar `"overrides": { "unzipper": "^0.12.5" }` en `frontend/package.json` (el mismo override ya existe en `analysis-svc/package.json` y su `npm ls` muestra `exceljs@4.4.0 → unzipper@0.12.5`) | Ninguno inicialmente; `exceljs` se usa en `frontend/src/lib/parser.ts:81` (`await import('exceljs')`) llamado por `src/lib/analyzer.ts:512` (ruta de análisis en cliente) y en tests `src/lib/parser.test.ts:1`. `unzipper@0.12.5` es la última publicada. npm propone `exceljs@1.7.0` (downgrade breaking) porque `exceljs@4.4.0` (latest) sigue declarando `unzipper ^0.10.11`. | 1 archivo package.json + lockfile | `cd frontend && npm ci && npm test` (especialmente `src/lib/parser.test.ts`) y prueba manual de subida `.xlsx` en `/analisis`; comparar `npm audit --omit=dev`. Si rompe API de unzipper, descartar override y aceptar riesgo documentado. | Medio (cambio de dependencia transitiva con major 0.x). Rollback: revert commit/lockfile. | ux-frontend + qa-seguridad |
| B6 | Dev-only criticals | `npm audit fix` en `analysis-svc`, `payment-svc`, `notification-svc`, `admin-svc` (vite 8.3.0-8.3.6 vía vitest 5.1.0 → fixAvailable true; latest vite 8.4.6) y `frontend` (`cross-spawn` 7.0.0-7.1.0 → fixAvailable true). **No están en `--omit=dev`**, no llegan a producción. | Solo lockfiles | 5 × lockfile | `npm ci && npm run build && npm test` por paquete; `npm audit --omit=dev` sigue 0 en dev-only. | Bajo. Rollback: checkout lockfiles. | qa-seguridad |
| B7 | Alinear `next` 16.5.1 → 16.5.3 (latest, publicada 2026-12-17) | `frontend/package.json` `"next": "^16.5.3"` (y opcionalmente `eslint-config-next`/`@next/mdx` a `^16.5.3` si se quiere coherencia) | Ninguno | 2 archivos (package.json + lockfile) | `npm ci && npm run typecheck:ci && npm test && npm run lint && npm run build` + e2e | Muy bajo (patch). Rollback: revert. | ux-frontend |
| B8 | Limpiar MDX no usado (opcional) | quitar `@next/mdx`, `@mdx-js/loader`, `@mdx-js/mdx`, `@mdx-js/react`, `@types/mdx` si se confirma que no se usarán páginas MDX | quitar `withMDX` de `next.config.js:3-5,185` y `frontend/mdx-components.tsx`; los `.mdx` de `src/content/blog` son leídos por `gray-matter` (`src/lib/blog.ts:21-37`), no compilados por `@next/mdx`. | ~4 archivos + lockfile | `npm ci && typecheck:ci && npm test && npm run lint && npm run build` (blog sigue generando las 4 páginas SSG) | Bajo. Rollback: revert. | ux-frontend |

### 4.6 Gates ejecutados en esta corrida (HEAD `582c6d1`, Next 16.5.1; `frontend` sin cambios entre `32cc064` y `582c6d1`, `analysis-svc` re-ejecutado en `582c6d1`)

```text
$ cd frontend && npm ci
exit=0

$ cd frontend && npm run typecheck:ci
> cobro-detector@0.1.0 typecheck:ci
> tsc --noEmit -p tsconfig.check.json

exit=0

$ cd frontend && npm test
Test Suites: 1 skipped, 20 passed, 20 of 21 total
Tests:       4 skipped, 124 passed, 128 total
Snapshots:   0 total
Time:        9.382 s
Ran all test suites in 2 projects.
exit=0

$ cd frontend && npm run lint
✖ 52 problems (0 errors, 52 warnings)
  0 errors and 3 warnings potentially fixable with the `--fix` option.
exit=0

$ cd frontend && NEXT_DIST_DIR=.next-build NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=dummy-anon-key npm run build
> next build
▲ Next.js 16.5.1 (Turbopack)
⚠ `experimental.instrumentationHook` is no longer needed, because `instrumentation.js` is available by default. You can remove it from next.config.js.
⚠ Invalid next.config.js options detected:
⚠     Unrecognized key(s) in object: 'instrumentationHook' at "experimental"
⚠ See more info here: https://nextjs.org/docs/messages/invalid-next-config
⚠ Warning: Next.js inferred your workspace root, but it may not be correct.
 We detected multiple lockfiles and selected the directory of /Users/eduardoviguera/orca/workspaces/cobro-detector/qa-seguridad-audit-next16/package-lock.json as the root directory.
 To silence this warning, set `turbopack.root` in your Next.js config, or consider removing one of the lockfiles if it's not needed.
   See https://nextjs.org/docs/app/api-reference/config/next-config-js/turbopack#root-directory for more information.
 Detected additional lockfiles:
   * /Users/eduardoviguera/orca/workspaces/cobro-detector/qa-seguridad-audit-next16/frontend/package-lock.json

✓ Running next.config.js took 61ms
- Experiments (use with caution):
  ? instrumentationHook (invalid experimental key)
  · serverActions

⚠ The "middleware" file convention is deprecated. Please use "proxy" instead.

  To migrate automatically, run:
  npx @next/codemod@canary middleware-to-proxy .

  Learn more: https://nextjs.org/docs/messages/middleware-to-proxy
  Creating an optimized production build ...
✓ Compiled successfully in 15.4s
  Running TypeScript ...

  We detected TypeScript in your project and reconfigured your tsconfig.json file for you.
  The following suggested values were added to your tsconfig.json. These values can be changed to fit your project's needs:

  	- target was set to ES2017 (For top-level `await`. Note: Next.js only polyfills for the esmodules target.)
  	- include was updated to add '.next-build/types/**/*.ts'
  	- include was updated to add '.next-build/dev/types/**/*.ts'

  The following mandatory changes were made to your tsconfig.json:

  	- jsx was set to react-jsx (next.js uses the React automatic runtime)
  Finished TypeScript in 12.6s ...
  Collecting page data using 11 workers ...
  Generating static pages using 11 workers (0/21) ...
  Generating static pages using 11 workers (21/21) ...
  Finalizing page optimization ...

Route (app)
┌ ○ /
├ ○ /_not-found
├ ƒ /admin
├ ƒ /analisis
├ ƒ /api/csp-report
├ ƒ /api/storage/download-url
├ ƒ /api/storage/object
├ ƒ /api/storage/upload-url
├ ƒ /api/storage/wrap-key
├ ƒ /auth/callback
├ ○ /blog
├   /blog/[slug]
│ ├ ● /blog/caso-real-carnicero-rancagua
│ ├ ● /blog/comisiones-credito-cuotas-sin-interes
│ ├ ● /blog/guia-reclamar-cobros-banco
│ └ ● /blog/cobros-duplicados-estado-cuenta
├ ƒ /dashboard
├ ƒ /dashboard/analytics
├ ƒ /historial
├ ƒ /historial/[id]
├ ○ /icon.svg
├ ○ /login
├ ƒ /pago/exitoso
├ ƒ /pago/fallido
├ ƒ /precios
├ ƒ /referidos
└ ○ /seguridad

ƒ Proxy (Middleware)

○  (Static)   prerendered as static content
●  (SSG)      prerendered as static HTML (uses generateStaticParams)
ƒ  (Dynamic)  server-rendered on demand

exit=0
```

Nota: el build anterior modificó `frontend/tsconfig.json` (lo que se revirtió con `git checkout -- frontend/tsconfig.json`). Después de eso `git status --short` quedó vacío.

Servicios (baseline post-`npm ci`):

```text
$ for p in analysis-svc api-svc payment-svc notification-svc admin-svc; do (cd $p && npm run build; echo build_exit=$?; npm test; echo test_exit=$?); done
analysis-svc     build_exit=0  test_exit=0  Test Files 12 passed | 1 skipped (13); Tests 159 passed | 5 skipped (164)
api-svc           build_exit=0  test_exit=0  Test Files 7 passed (7);  Tests 35 passed (35)
payment-svc      build_exit=0  test_exit=0  Test Files 12 passed (12); Tests 98 passed (98)
notification-svc build_exit=0  test_exit=0  Test Files 9 passed (9);  Tests 51 passed (51)
admin-svc        build_exit=0  test_exit=0  Test Files 9 passed (9);  Tests 55 passed (55)
```

Nota: el bloque anterior se ejecutó en `32cc064`. En `582c6d1` se re-ejecutó `analysis-svc` (único paquete tocado por el commit `582c6d1`): `Test Files 13 passed | 1 skipped (14)`, `Tests 163 passed | 5 skipped (168)`, exit 0 (§2.6). `frontend` no cambió entre `32cc064` y `582c6d1`.

### 4.7 ¿Es seguro quedarse en Next 14.2.35 mientras se migra?

**No.** Next 14.2.35 es la última 14.x (`dist-tag next-14 = 14.2.35`) y está EOL con 26 advisories (3 CRITICAL, 9 HIGH). Aunque en este código algunas CRITICAL tienen exposición reducida por características no usadas (no `next/image`, no Server Actions, no Pages Router i18n, CSP sin nonces, producción Linux/Vercel), otras (DoS/RSC, y posiblemente Image Optimization) aplican y no existe workaround general. La mitigación correcta es actualizar a 15.5.24+/16.3.3+/16.4.1+/idealmente 16.5.3. **En `origin/main` ya está mitigado con Next 16.5.1**; si el checkout `incubadora` (que sigue en 14.2.35) es lo que se despliega, la mitigación es urgente: no desplegar esa rama y hacer merge/rebase desde `origin/main`.

---

## 5. `npx ts-node scripts/qa-check.ts`

### 5.1 Disponibilidad de `ts-node`

```text
$ cd frontend && ls node_modules/.bin/ts-node
ls: node_modules/.bin/ts-node: No such file or directory
```
`ts-node` no está declarado en `frontend/package.json`; en `frontend/package-lock.json` solo aparece como `peerDependencies` opcional de `@jest/core` (`"ts-node": ">=9.0.0"`, `peerDependenciesMeta.ts-node.optional: true`). Al ejecutar `npx ts-node`, npm lo resolvió desde su caché de `npx`:

```text
$ cd frontend && npx ts-node --version
v10.9.2
exit=0
```
Caché usada: `/Users/eduardoviguera/.npm/_npx/1bf7c3c15bf47d04/package.json` → `{"dependencies":{"ts-node":"^10.9.2"},"_npx":{"packages":["ts-node"]}}`; versión instalada en ese cache: `10.9.2` (coincide con `npm view ts-node version` → `10.9.2`).

### 5.2 Comando exacto y salida cruda (sin `.env.local`)

```sh
cd frontend && npx ts-node scripts/qa-check.ts; echo "exit=$?"
```

```text
(node:60072) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///Users/eduardoviguera/orca/workspaces/cobro-detector/qa-seguridad-audit-next16/frontend/scripts/qa-check.ts is not specified and it doesn't parse as CommonJS.
Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
To eliminate this warning, add "type": "module" to /Users/eduardoviguera/orca/workspaces/cobro-detector/qa-seguridad-audit-next16/frontend/package.json.
(Use `node --trace-warnings ...` to show where the warning was created)
🔍 Iniciando QA Check...

1. Verificando migraciones SQL...
✓ Migración existe: supabase/schema.sql
✓ supabase/schema.sql tiene contenido
✓ Migración existe: ../supabase/migrations
✓ ../supabase/migrations contiene migraciones .sql

2. Verificando endpoints API...
✓ Endpoint existe: src/app/api/storage/upload-url/route.ts
✓ src/app/api/storage/upload-url/route.ts tiene handler exportado
✓ Endpoint existe: src/app/api/storage/download-url/route.ts
✓ src/app/api/storage/download-url/route.ts tiene handler exportado
✓ Endpoint existe: src/app/api/storage/object/route.ts
✓ src/app/api/storage/object/route.ts tiene handler exportado
✓ Endpoint existe: src/app/api/storage/wrap-key/route.ts
✓ src/app/api/storage/wrap-key/route.ts tiene handler exportado

3. Verificando tipos de base de datos...
✓ database.types.ts existe
✓ Tipo existe para tabla: profiles
✓ Tipo existe para tabla: credits
✓ Tipo existe para tabla: orders
✓ Tipo existe para tabla: analyses
✓ Tipo existe para tabla: anomalies
✓ Tipo existe para tabla: companies
✓ Tipo existe para tabla: api_keys
✓ Tipo existe para tabla: company_members
✓ Tipo existe para tabla: events
✓ Tipo existe para tabla: claim_tracking
✓ Tipos de dominio en src/domain/index.ts

4. Verificando librerías...
✓ Dependencia instalada: next
✓ Dependencia instalada: @supabase/ssr
✓ Dependencia instalada: @supabase/supabase-js
✓ Dependencia instalada: mercadopago
✓ Dependencia instalada: docx
✓ Dependencia instalada: groq-sdk
✓ Dependencia instalada: zod
✓ Dependencia instalada: pdf-lib
✓ Dependencia instalada: pdf-parse
✓ Dependencia instalada: exceljs
✗ Archivo .env.local existe

5. Verificando archivos de configuración...
✓ next.config.js existe
✓ tailwind.config.ts existe

6. Verificando documentación...
✓ README.md existe

==================================================
📊 RESUMEN: 37 pasaron, 1 fallaron
==================================================

❌ ERRORES:
  - Archivo .env.local existe
exit=1
```

### 5.3 Corrida con `.env.local` mínimo de placeholder

Se creó el archivo solo con una línea no secreta (`NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321`), se ejecutó el mismo comando y se borró inmediatamente:

```sh
printf 'NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321\n' > frontend/.env.local
cd frontend && npx ts-node scripts/qa-check.ts; echo "exit=$?"
rm -f .env.local
```

```text
(node:60298) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///Users/eduardoviguera/orca/workspaces/cobro-detector/qa-seguridad-audit-next16/frontend/scripts/qa-check.ts is not specified and it doesn't parse as CommonJS.
Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
To eliminate this warning, add "type": "module" to /Users/eduardoviguera/orca/workspaces/cobro-detector/qa-seguridad-audit-next16/frontend/package.json.
(Use `node --trace-warnings ...` to show where the warning was created)
🔍 Iniciando QA Check...

1. Verificando migraciones SQL...
✓ Migración existe: supabase/schema.sql
✓ supabase/schema.sql tiene contenido
✓ Migración existe: ../supabase/migrations
✓ ../supabase/migrations contiene migraciones .sql

2. Verificando endpoints API...
✓ Endpoint existe: src/app/api/storage/upload-url/route.ts
✓ src/app/api/storage/upload-url/route.ts tiene handler exportado
✓ Endpoint existe: src/app/api/storage/download-url/route.ts
✓ src/app/api/storage/download-url/route.ts tiene handler exportado
✓ Endpoint existe: src/app/api/storage/object/route.ts
✓ src/app/api/storage/object/route.ts tiene handler exportado
✓ Endpoint existe: src/app/api/storage/wrap-key/route.ts
✓ src/app/api/storage/wrap-key/route.ts tiene handler exportado

3. Verificando tipos de base de datos...
✓ database.types.ts existe
✓ Tipo existe para tabla: profiles
✓ Tipo existe para tabla: credits
✓ Tipo existe para tabla: orders
✓ Tipo existe para tabla: analyses
✓ Tipo existe para tabla: anomalies
✓ Tipo existe para tabla: companies
✓ Tipo existe para tabla: api_keys
✓ Tipo existe para tabla: company_members
✓ Tipo existe para tabla: events
✓ Tipo existe para tabla: claim_tracking
✓ Tipos de dominio en src/domain/index.ts

4. Verificando librerías...
✓ Dependencia instalada: next
✓ Dependencia instalada: @supabase/ssr
✓ Dependencia instalada: @supabase/supabase-js
✓ Dependencia instalada: mercadopago
✓ Dependencia instalada: docx
✓ Dependencia instalada: groq-sdk
✓ Dependencia instalada: zod
✓ Dependencia instalada: pdf-lib
✓ Dependencia instalada: pdf-parse
✓ Dependencia instalada: exceljs

5. Verificando archivos de configuración...
✓ Archivo .env.local existe
✓ next.config.js existe
✓ tailwind.config.ts existe

6. Verificando documentación...
✓ README.md existe

==================================================
📊 RESUMEN: 38 pasaron, 0 fallaron
==================================================
exit=0
```

### 5.4 Análisis de fallos

- **Único fallo en la corrida sin `.env.local`:** `Archivo .env.local existe`, en `frontend/scripts/qa-check.ts:96`:
  ```ts
  check(fs.existsSync('.env.local'), 'Archivo .env.local existe')
  ```
  Es una **precondición de entorno**, no un defecto de la aplicación: `.env.local` está explícitamente gitignored (`frontend/.gitignore:25-29` `.env*.local`, `.env`; raíz `.gitignore:1-3,26-27` `.env`, `.env.*`, `.env.local`, `.env.*.local`), y no debe commitearse (tiene secretos). El script solo verifica existencia, no lee valores.
- **Todos los demás checks pasan** sin `.env.local` (37/38): migraciones SQL (`supabase/schema.sql`, `../supabase/migrations`), 4 route handlers de storage con handler exportado, `src/types/database.types.ts` con las 10 tablas requeridas, `src/domain/index.ts`, las 10 dependencias (`next`, `@supabase/ssr`, `@supabase/supabase-js`, `mercadopago`, `docx`, `groq-sdk`, `zod`, `pdf-lib`, `pdf-parse`, `exceljs`), `next.config.js`, `tailwind.config.ts` y `README.md`.
- **Con `.env.local` placeholder:** 38 pasaron, 0 fallaron, exit 0. No se usó ningún secreto real y el archivo se eliminó al terminar (`ls -la .env*` muestra solo `.env.example`).
- **Warning no fatal:** `MODULE_TYPELESS_PACKAGE_JSON` de Node 24 al ejecutar `scripts/qa-check.ts` bajo `ts-node@10.9.2`; no afecta el resultado.
- **`scripts/qa-check.ts` de `origin/main` vs checkout del owner:** son idénticos. `diff -u <(git show origin/main:frontend/scripts/qa-check.ts) frontend/scripts/qa-check.ts` → `diff_worktree_exit=0`; `diff -u` contra `/Users/eduardoviguera/orca/cobro-detector/frontend/scripts/qa-check.ts` → `diff_owner_exit=0`.

---

## 6. Hallazgos adicionales / discrepancias

1. **Premisa Next 14.2.35 vs `origin/main` real:** `origin/main` (`582c6d1`; matriz medida en `32cc064` y re-verificada en `582c6d1`) ya está en Next 16.5.1 + React 19.3.1 desde el commit `07aa6b5` (2026-12-14 20:54:44 -0300). La descripción de la tarea (`next ^14.2.35`, `@next/mdx ^16.2.6`, `@sentry/nextjs ^11.11.0`, `eslint-config-next ^14.2.35`, `mercadopago ^3.6.1`, `zod ^4.6.7`) coincide con el checkout del owner en rama `incubadora` (`b727965`, merge-base, 21 commits detrás de `origin/main`), no con `origin/main`. No se modificó ese checkout.
2. **`.opencode/todo.md` no existe en `origin/main`**; solo está en el checkout del owner (`Nov 8 23:31`). Además sus números de "Línea base" son conteos de tests (lo dice `frontend jest 37 ✅`), no conteos de vulnerabilidades. Los tests hoy son mucho mayores (frontend 124 passed; analysis 163 @582c6d1; payment 98; notification 51; admin 55; api 35).
3. **`npm ci` muestra "1 critical"** en frontend, analysis-svc, payment-svc, notification-svc y admin-svc, pero **no es producción**: `npm audit --omit=dev` da 0 critical. Los criticals full-audit son dev-only: `cross-spawn` 7.0.0-7.1.0 (frontend, dev vía jest/otros) y `vite` 8.3.0-8.3.6 (4 servicios, dev vía vitest 5.1.0). Ambos con `fixAvailable: true`.
4. **`frontend/next.config.js` conserva configuración de Next 14:** `experimental.instrumentationHook: true` (líneas 115-116) es clave inválida en Next 16 y genera 2 warnings de build; `experimental.serverActions.bodySizeLimit` sigue soportado. Además el comentario en `src/instrumentation.ts:4-5` menciona el flag de Next 14.
5. **`frontend/src/middleware.ts` sigue con la convención deprecada** en Next 16; build warning `The "middleware" file convention is deprecated. Please use "proxy" instead.` (aún funciona; build lo rotula `ƒ Proxy (Middleware)`).
6. **`next build` modifica `frontend/tsconfig.json`** (jsx `preserve` → `react-jsx`, `target: ES2017`, include `.next/types/**/*.ts`): en un checkout limpio, correr `npm run build` deja el árbol sucio. Se restauró el archivo con `git checkout -- frontend/tsconfig.json`. Conviene commitear esos cambios.
7. **`@next/mdx` y `@mdx-js/*` no se usan en la compilación de ninguna página:** no hay páginas `.md`/`.mdx` en `src/app`; los 4 `.mdx` de `src/content/blog` se leen como texto con `gray-matter` en `src/lib/blog.ts:21-37`. `mdx-components.tsx` existe. Además `@mdx-js/loader@3.1.1` declara peer `webpack >=5` aunque Next 16 usa Turbopack por defecto; es un riesgo latente si se agrega una página `.mdx`.
8. **`sharp` pasó de no estar en el lock de Next 14 a `0.35.6` en Next 16.5.1** (optionalDependency de `next`), lo que cubre el requisito `>=0.35.5` del advisory SVG.
9. **`exceljs`/`unzipper` en frontend:** `exceljs` es dependencia directa de producción y se usa en `frontend/src/lib/parser.ts:81` (`await import('exceljs')`), invocado desde `src/lib/analyzer.ts:512` (flujo de análisis en cliente). `exceljs@4.4.0` (latest) sigue dependiendo de `unzipper ^0.10.11` y el lock resuelve `unzipper@0.10.14` (vulnerable <=0.12.4); `analysis-svc` ya fuerza `overrides.unzipper: "^0.12.5"` y resuelve `unzipper@0.12.5`.
10. **`next` 16.5.1 vs 16.5.3:** `npm view next version` → `16.5.3` (publicada 2026-12-17). `16.5.1` no tiene advisories en OSV hoy (0), pero conviene actualizar a 16.5.3.
11. **`frontend/package.json` ya no tiene pin React 18 ni `eslint-config-next` 14**; el lock resuelve React 19.3.1 y `eslint-config-next` 16.5.1. `npx next lint` ya no existe (Next 16 lo trata como directorio `lint`).
12. **Root `package.json`:** solo `devDependencies.supabase ^3.0.0` (8 paquetes instalados, 0 vulnerabilidades); no tiene scripts (`build`, `test`, `lint`, `typecheck:ci`, `test:e2e` = null).
13. **Apéndice A — auditoría del checkout owner (rama `incubadora`, extraída con `git show`, sin tocar el checkout):** `frontend` reporta `{moderate:1, high:3, critical:1, total:5}` con `next` critical (fix 16.5.3), `exceljs` high, `unzipper` high, `glob` moderate, `minimatch` high; `analysis-svc` `{moderate:2, high:3, total:5}`; `api-svc`, `payment-svc`, `notification-svc`, `admin-svc` `{moderate:2, high:1, total:3}` cada uno. Es decir, los lockfiles de `incubadora` están aún más atrás que `origin/main`.

---

## 7. Qué NO se pudo verificar y por qué

1. **`npm run test:e2e` (Playwright) no fue ejecutado.** Requiere Supabase local levantado en `http://127.0.0.1:54321` y credenciales `TEST_EMAIL`/`TEST_PASSWORD` (ver `frontend/playwright.config.ts`, `frontend/AGENTS.md`). Verificación hecha: `curl -s -o /dev/null -w 'http=%{http_code}\n' --max-time 3 http://127.0.0.1:54321` → `http=000` (no alcanzable). No se creó Supabase local ni credenciales falsas. **Pendiente:** correr e2e en ambiente con Supabase local al validar B2/B3/B5/B7.
2. **No se probó explotabilidad en vivo** de los advisories de Next 14.2.35 contra un deployment real (ni staging ni producción). La evaluación de exposición se hizo por inspección de código/configuración (sin `next/image`, sin Server Actions, CSP sin nonces, sin rewrites, producción Vercel/Linux) y consultas a OSV/GitHub Advisory API; el vector AVIF/SVG depende de la exposición del Image Optimizer en el hosting real y no se pudo comprobar en vivo.
3. **No se desplegó ni se tocó Vercel/Supabase**; no se ejecutaron migraciones SQL ni se consultó la base de datos de producción.
4. **No se modificó, commiteó ni pusheó código del repo.** Solo se corrieron `npm ci` / builds / tests / audits, que dejan únicamente `node_modules/` ignorados (los artefactos `.next-build/`, `next-env.d.ts` y `dist/` generados durante las pruebas fueron borrados; `frontend/tsconfig.json` fue restaurado). Este informe (`QA_ITEM10_REPORT.md`) queda como archivo sin trackear.
5. **No se ejecutaron tests de integración de cola de `analysis-svc` con Redis** (`REDIS_TEST_URL`), porque no había Redis disponible y no hace falta para la migración de Next (el `npm test` de analysis-svc pasó con 163 tests y 5 skips esperados de integración en `582c6d1`).

---

## Anexo — Reproducibilidad / archivos temporales

- `/tmp/audit-frontend.json`, `/tmp/audit-analysis-svc.json`, `/tmp/audit-api-svc.json`, `/tmp/audit-payment-svc.json`, `/tmp/audit-notification-svc.json`, `/tmp/audit-admin-svc.json`, `/tmp/audit-root.json` — salidas JSON de `npm audit --omit=dev --json` de hoy.
- `/tmp/audit-next14.json`, `/tmp/audit-next14.txt` — auditoría del lockfile de `07aa6b5^` (`next@14.2.35`) en `/tmp/next14-audit`.
- `/tmp/osv-next-14.2.35.json`, `/tmp/osv-next-16.5.1.json` — consultas OSV.
- `/tmp/audit-full-*.json` — auditorías completas (incluyendo dev) para separar dev-only criticals.
- `/tmp/ci-*.log`, `/tmp/ci-*.exit` — logs y exit codes de `npm ci`.
