# Database

## Tablas principales
- `analyses` — análisis (status, raw_data append-only, storage_driver, wrapped KEK)
- `anomalies` — anomalías detectadas (user_id, analysis_id)
- `credits` — créditos por usuario/empresa (user_id, company_id)
- `profiles` — perfiles de usuario (is_admin)
- `companies` — empresas
- `orders` — órdenes de pago (status CAS)
- `payment_events` — eventos de pago (append-only, idempotencia)
- `events` — eventos de producto (tabla canónica, RLS)
- `api_keys`, `api_logs` — API keys y logs
- `claim_tracking` — tracking de reclamos
- `referrals` — referidos

## RLS
- Por `auth.uid()` en todas las tablas de usuario.
- `service_role` solo server-side (bypassa RLS).
- `internal.*` restringido.
- `product_events` view con `security_invoker=true` desde `20261123000000` (si no aplicada, evadía RLS).

## RPCs de dinero (SECURITY DEFINER, atómicas)
- `charge_analysis_credit`, `refund_analysis_credit` (company-aware)
- `confirm_order_paid` (CAS de orden + crédito en transacción)
- `add_credits`, `consume_credit`
- `get_analysis_report` (solo status=completed, nunca expone DEK)
- `mark_analysis_failed` (no mata awaiting_payment)
- `verify_api_key` (EXECUTE revocado a anon por PR #11; solo service_role)
- `record_payment_event`, `is_payment_event_processed`

## Migraciones (orden)
1. `20261109_security_hardening.sql`
2. `20261110000100_analyses_schema_align.sql`
3. `20261110000200_analyses_paywall.sql`
4. `20261113000000_fase0_integridad.sql`
5. `20261113100000_payment_webhook_idempotency.sql`
6. `20261113110000_analyses_storage_driver.sql`
7. `20261119000000_reconcile_product_events.sql`
8. `20261119000100_db_hardening_scalability.sql`
9. `20261123000000_db_hardening_fixes.sql` (PR #6, mergeado)
10. `20261208000000_db_hardening2_p0.sql` (PR #11, mergeado)

## Ventana en prod
Las migraciones 9 y 10 están mergeadas pero pendientes en la nube. Para aplicarlas, seguir `scripts/PROD-WINDOW-CHECKLIST.md` (pre-checks read-only, backup/PITR, orden 20261208 ↔ 20261123, verificación con `scripts/verify-db-hardening.sql`, smoke de dinero y rollback sin `DOWN`).

## Gotchas DB
- `analyses.status` CHECK excluye `pending` en 20261123 (corregido en 20261208).
- `anomalies` legible por dueño sin `status=completed` → evade paywall (corregido).
- `analyses_with_company` view usaba `a.*` (incluía DEK/raw_data) → corregido.
- Pago aprobado puede perderse si falla lectura de orden (adapter devuelve null, webhook responde 200) → corregido.
- `mark_analysis_failed` podía matar `awaiting_payment` pagado → corregido.

Ver [[08-Gotchas]], [[09-Decisions]].
