# Revisión Ruflo: módulo más riesgoso — admin-svc metrics repository

Fecha: 2026-12-13 (sesión worker)

## Módulo elegido

`admin-svc/src/infrastructure/adapters/supabase-metrics.repository.ts`
(`SupabaseMetricsRepository`), usado por `GetMetricsUseCase` / `GetSystemHealthUseCase`
y servido por las rutas admin (`/v1/metrics`).

Candidatos considerados (según `knowledge/08-Gotchas.md`):
- `analysis-svc/.../parser.ts`: el bug de `exceljs` `.default` en ESM ya está
  corregido en el código (`exceljsNamespace.default ?? exceljsNamespace`) y cubierto
  por tests. Gotcha desactualizado (drift docs↔código).
- `frontend/src/lib/services/analysis.service.ts`: código presuntamente muerto /
  duplica escrituras; riesgo de mantenimiento pero sin bug funcional inmediato
  comprobable y con cobertura superficial.
- `admin-svc/.../supabase-metrics.repository.ts`: elegido por bug funcional
  concreto (errores PostgREST ignorados) + scans completos en memoria + cero tests
  a nivel de adaptador.

## Riesgos encontrados

1. Errores PostgREST ignorados silenciosamente. Supabase JS no lanza en errores
   de PostgREST; devuelve `{ data, error }`. El repositorio hace `data ?? []` /
   `count ?? 0`, por lo que un fallo de permisos/RLS/DB se traduce en métricas en
   cero sin ninguna señal. El dashboard admin mostraría datos vacíos sin alerta.
2. `getSystemHealth` reporta "healthy" aunque la BD esté caída/degradada, porque
   el cliente no lanza y `count` queda `null` (0 users) pero `status` sigue siendo
   `'healthy'` y `groqStatus: 'operational'`.
3. Full scan en memoria en cada render del dashboard. `analyses` y `orders` se
   leen completos y se agregan con `reduce`/`Set` en Node. Sin paginación ni
   rollup; crece con el volumen de datos (OOM / latencia).
4. Sin validación de errores en `Promise.all`. Si una de las 4 queries falla, el
   resto se ignora y se devuelven ceros parciales.
5. Cobertura cero a nivel de adaptador (solo `GetMetricsUseCase` mockeaba el
   puerto). Ningún test ejercitaba el adaptador real.

Ruflo (`npx ruflo@latest security scan`, `analyze_file-risk`) no detectó issues
heurísticos (análisis estático superficial); los riesgos son de lógica de
negocio/operación, no de patrones de código.

## Tests escritos

Archivo nuevo: `admin-svc/src/infrastructure/adapters/supabase-metrics.repository.test.ts`
(8 tests nuevos; total admin-svc pasó de 10 a 18).

Casos:
- `getDashboardMetrics` agrega correctamente usuarios/análisis/anomalías/recuperado/
  revenue/usuarios activos.
- Retorna ceros sin datos.
- Documenta el comportamiento actual de ignorar errores PostgREST (comentario
  RIESGO CONOCIDO).
- Coerciona `recoverable_amount`/`amount_clp` faltantes a 0.
- Verifica que se consultan las 4 tablas esperadas.
- `getSystemHealth`: healthy cuando la BD responde.
- `getSystemHealth`: degraded cuando la BD lanza.
- Documenta que reporta healthy ante error PostgREST (RIESGO CONOCIDO).

## Resultado

- `npm test` (admin-svc): 18 passed (4 archivos).
- `npm run build`: tsc OK, sin errores.
- `npm run lint`: OK.
- No se modificó código de producción ni se mergeó nada. Los riesgos quedan
  documentados para una futura corrección.

## Siguientes pasos sugeridos (no aplicados)

1. Propagar `error` de cada query y lanzar (o retornar estado degradado) en lugar
   de silenciar.
2. `getSystemHealth` debe basarse en `dbResult.error`.
3. Reemplazar full scan por vistas/materialized views o RPCs agregadas en BD.
