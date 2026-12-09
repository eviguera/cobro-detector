# Overview

## Qué es
CobroDetector analiza cartolas bancarias (CSV/XLSX/PDF) para detectar cobros indebidos, anomalías y sobrecobros. Genera reportes recuperables.

## Stack
- **Frontend**: Next.js 14 (App Router), React, TypeScript, Tailwind, shadcn/ui, Vercel (Root Dir = `frontend/`)
- **Backend**: 5 microservicios Fastify (Node.js, ESM, TypeScript)
- **DB**: Supabase (Postgres, RLS, RPCs SECURITY DEFINER)
- **Cola**: Redis (analysis-svc worker separado, claim/ack Lua, DLQ, reaper)
- **IA**: Groq (opcional, no debe tumbar análisis)
- **Pagos**: MercadoPago
- **Storage**: Supabase Storage o S3 (driver por fila `analyses.storage_driver`)
- **Deploy**: Vercel (frontend), Docker Compose (servicios), Supabase Cloud (DB)

## Repo
`/Users/eduardoviguera/orca/cobro-detector` — monorepo. La raíz solo tiene devDep supabase; no hay app ni build en raíz. Instalar/compilar/testear por paquete.

## Usuarios
- Dueño: Eduardo Viguera
- Agentes: frontend-agent, backend-agent, database-agent, devops-agent (Orca bots)
- Jefe (CTO bot) supervisa y recibe reportes diarios (18:00)
