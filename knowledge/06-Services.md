# Services

## Puertos y roles
| Servicio | Puerto | Rol |
|---|---|---|
| analysis-svc | 3001 | Análisis de cartolas + worker Redis + IA Groq (opcional) |
| payment-svc | 3002 | MercadoPago, webhooks, créditos, órdenes |
| notification-svc | 3003 | Notificaciones, claim reminders |
| api-svc | 3004 | API keys, verificación (`verify_api_key`) |
| admin-svc | 3005 | Panel admin, métricas |

## analysis-svc (el más complejo)
- **Dos procesos**: HTTP (`dist/index.js`) + worker (`dist/worker.js`).
- Cola Redis: claim/ack con Lua, DLQ, reaper, SIGTERM.
- Fallos de negocio son terminales + reembolso; solo transitorios reintentan.
- IA (Groq) es opcional: un fallo no debe tumbar el análisis.
- `npm run benchmark -- --strict` es el gate del motor de análisis.

## payment-svc
- MercadoPago, webhooks, idempotencia.
- Dinero solo en RPCs atómicas (`confirm_order_paid` CAS + crédito).
- `expectedStatus` para updates CAS.

## notification-svc
- Envío de notificaciones, claim reminders (limit 200).
- Health Redis.

## api-svc
- API keys, `verify_api_key` (SECURITY DEFINER, ejecutable por anon, intencional).
- Exporta handler serverless para Vercel (PR #10).

## admin-svc
- Panel admin, métricas (full scans en memoria → candidato a rollup SQL).
- Health.

## CORS
`CORS_ORIGINS` obligatorio en prod (los servicios no arrancan sin él).

Ver [[02-Architecture]], [[04-File-Map]].
