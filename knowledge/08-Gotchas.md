# Gotchas

## Errores conocidos (no repetir)
1. **parser.ts exceljs**: `import('exceljs')` en ESM expone `Workbook` en `.default`; toda lectura `.xlsx` falla en producción. Fix pendiente.
2. **Next.js actualizado a 16.5.1** (PR frontend plan F1). Vuln CRITICAL de 14.2.35 resuelta. Mantener en 16.x.
3. **@sentry/nextjs**: NO está en package.json. next.config.js lo requiere condicionalmente. No agregar configs de Sentry sin la dep (causa TS2307).
4. **Drift docs↔código**: endémico. Siempre verificar contra SQL/config ejecutable.
5. **product_events view**: `security_invoker=true` desde `20261123000000`. Si no aplicada, salta RLS de `events`. Usar `events` como tabla canónica.
6. **api_logs RLS**: sí tiene RLS en el repo; verificar en prod.
7. **Tablas append-only** (`events`, `api_logs`, `payment_events`, `analyses.raw_data`) crecen sin retención. `cleanup_old_api_logs()` existe pero no está programado.
8. **Supabase local**: corre en host (no en compose). Servicios+Redis en compose. Frontend aparte.
9. **CORS_ORIGINS** obligatorio en prod (servicios no arrancan sin él).
10. **KEK** `ANALYSIS_KEY_ENCRYPTION_KEY` debe ser la misma en frontend server y analysis-svc.
11. **Vercel Root Directory** = `frontend`; no reintroducir `rootDirectory` en vercel.json.
12. **CI**: Node 22, ubuntu-24.04 (Playwright no instala deps en 26.04). Dummy `NEXT_PUBLIC_SUPABASE_*` obligatorios.
13. **Auditoría frontend**: `lib/services/analysis.service.ts` + `lib/analysis-queue.ts` son candidatos a código muerto (duplican escrituras del analysis-svc).
14. **Select * en admin**: `src/app/(dashboard)/admin/page.tsx` lee conteos globales sin filtro de usuario; garantía real depende de policies de admin en BD.

Ver [[03-Conventions]], [[05-Database]].
