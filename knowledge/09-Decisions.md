# Decisions (ADR)

## ADR-001: Hexagonal en frontend
- **Decisión**: domain → application → infrastructure → ui.
- **Por qué**: separación de concerns, testabilidad, intercambiabilidad de adapters (storage driver supabase/s3).
- **Dónde**: `frontend/src/{domain,application,infrastructure,ui}`.

## ADR-002: Dinero solo en RPCs atómicas
- **Decisión**: toda operación de créditos/órdenes va por RPC `SECURITY DEFINER` con locks.
- **Por qué**: evita race conditions, garantiza atomicidad (CAS en `confirm_order_paid`).
- **Dónde**: `supabase/migrations/*_paywall.sql`, `payment-svc/src/infrastructure/adapters/`.

## ADR-003: service_role solo server-side
- **Decisión**: nunca exponer service_role en frontend; todo sujeto a RLS.
- **Por qué**: seguridad, evita bypass de RLS por cliente.

## ADR-004: IA (Groq) opcional
- **Decisión**: un fallo de IA no tumba el análisis.
- **Por qué**: robustez; el análisis core no depende de IA.

## ADR-005: Storage driver por fila
- **Decisión**: `analyses.storage_driver` determina si se usa Supabase Storage o S3.
- **Por qué**: flexibilidad de despliegue, migración gradual.

## ADR-006: verify_api_key SECURITY DEFINER (EXECUTE revocado a anon por PR #11)
- **Decisión**: `public.verify_api_key` es SECURITY DEFINER; EXECUTE revocado a anon por PR #11 (solo service_role).
- **Por qué**: API keys se verifican desde el frontend sin auth de usuario.

## ADR-007: Pruebas funcionales obligatorias antes de main
- **Decisión**: ningún agente puede aplicar/mergear a main sin pruebas funcionales con evidencia.
- **Por qué**: regla innegociable del owner. No se puede transgredir.

## ADR-008: Visual revertido a estilo original
- **Decisión**: se revirtieron los cambios visuales de a0652b9 a 8d5a8dd (commit 23ca6ce).
- **Por qué**: el owner consideró que el nuevo estilo visual era "horrible".
- **Pendiente**: limpieza de dependencias no usadas (Next 15, @tanstack, zustand, framer-motion, react-hook-form).

Ver [[03-Conventions]].
