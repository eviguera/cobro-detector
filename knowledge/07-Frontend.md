# Frontend

## Stack
Next.js 14 (App Router), React, TypeScript, Tailwind, shadcn/ui. Vercel Root Directory = `frontend/`.

## Estructura hexagonal
```
src/
├── domain/           # Entidades y tipos
├── application/      # Casos de uso
├── infrastructure/
│   ├── http/         # Clientes HTTP a microservicios
│   └── adapters/     # Supabase, storage, etc.
├── ui/               # Componentes React
├── components/       # Componentes compartidos
├── lib/              # Utilidades, Supabase clients
├── app/              # Rutas (App Router)
└── types/            # Tipos (database.types.ts)
```

## Convenciones frontend
- **No API routes de negocio**: toda lógica por HTTP a microservicios.
- **Supabase directo** solo para auth, Storage y crear fila `analyses`.
- Usar `tables(client)` helper para DB server-side.
- `getUser()` en páginas/layout/middleware; `getSession` solo en `infrastructure/http/client.ts` para adjuntar token a microservicios.
- Cero `service_role` en frontend; todo sujeto a RLS.
- Storage: drivers `supabase` | `s3`; acceso detrás del puerto en `supabase-storage.adapter.ts`.

## Gates
- `npm run typecheck:ci` (= `tsc --noEmit -p tsconfig.check.json`) es el gate estable.
- `npm test` (Jest, 60 tests).
- `npm run test:e2e` (Playwright, con Supabase local).
- `typescript.ignoreBuildErrors: false` en next.config.js.

## Gotchas frontend
- `next dev/build` puede reinsertar `.next/types/**/*.ts` en `tsconfig.json` y romper `tsc` paralelo → usar `distDir = NEXT_DIST_DIR || '.next'`.
- `@sentry/nextjs` NO está en deps; next.config.js lo requiere condicionalmente (si hay DSN). No agregar configs de Sentry sin la dep.
- `lib/services/analysis.service.ts` + `lib/analysis-queue.ts` son candidatos a código muerto (duplican escrituras del analysis-svc).

Ver [[03-Conventions]], [[08-Gotchas]].
