# Testing

## Gates (verificar en este orden)

### Frontend
```bash
cd frontend && npm ci && npm run typecheck:ci && npm test
```
- `typecheck:ci` = `tsc --noEmit -p tsconfig.check.json` (gate estable).
- Jest: 60 tests (9 suites, 1 skipped).

### Servicios
```bash
cd <svc> && npm ci && npm run build && npm test
```
- analysis-svc: 126 pass / 5 skipped (Redis). `npm run benchmark -- --strict` (6/6).
- payment-svc: 75 pass. notification-svc: 28 pass. api-svc: 1 pass. admin-svc: 10 pass.

### E2E
```bash
cd frontend && TEST_EMAIL=... TEST_PASSWORD=... npm run test:e2e
```
Requiere Supabase local levantado. Playwright arranca `next dev` por sí mismo.

### QA check
```bash
npx ts-node scripts/qa-check.ts
```
Verifica rutas `/api/storage/*`, tipos y dependencias.

### Carga
```bash
docker run ... grafana/k6 run scripts/load/k6-300-*.js
```

## CI (GitHub Actions)
- Node 22, ubuntu-24.04.
- Jobs: lint, test-frontend, test-microservices (×5), test-e2e, docker-build-check.
- Dummy `NEXT_PUBLIC_SUPABASE_*` obligatorios para renderizar páginas públicas.

Ver [[03-Conventions]], [[08-Gotchas]].
