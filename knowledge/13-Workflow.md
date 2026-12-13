# Workflow — Mejora Controlada por CTO

## Flujo de una mejora (feature/fix)

```
1. Propuesta → Jefe evalúa y asigna área
2. Agente de área investiga (solo lectura) → reporte
3. Jefe autoriza implementación
4. Worker implementa en rama propia (PR)
5. Agente ejecuta pruebas funcionales (SOUL.md:14 innegociable)
6. CI verde + evidencia funcional en PR
7. Jefe revisa y mergea (o owner si destructivo)
8. Reporte diario a Jefe (18:00)
```

## Roles del equipo

| Agente | Área | Reporta a | Scope |
|---|---|---|---|
| frontend-agent | Next.js 14, UI, tests/E2E | Jefe | `frontend/` |
| backend-agent | 5 microservicios Fastify | Jefe | `*-svc/` |
| database-agent | Supabase, migraciones, RLS | Jefe | `supabase/`, `frontend/supabase/` |
| devops-agent | Docker, CI, deploy, monitoreo | Jefe | `docker*`, `scripts/`, `.github/`, `vercel.json` |
| customer-finder | Búsqueda de clientes | Jefe | Outreach, leads, prospectos |

## Reglas del flujo
- **Regla innegociable**: pruebas funcionales obligatorias antes de aplicar a main.
- **Acciones destructivas** (merge main, aplicar migraciones prod, force push) requieren confirmación explícita del owner.
- **Cada agente trabaja solo en su área** — no se cruzan.
- **Jefe supervisa y reporta** — no edita código directamente.
- **Reportes diarios a las 18:00** a Jefe (chat).
- **2do cerebro**: consultar `knowledge/` antes de explorar código.

## Uso de Ruflo
- Ruflo MCP disponible en OpenCode: `npx -y ruflo@latest mcp start`
- Ruflo proporciona: memoria, swarm, agent coordination, 314+ MCP tools.
- Para tareas complejas: usar Ruflo swarm para coordinar múltiples agentes.
- Comando: `Use a ruflo swarm to review [modulo]: find the riskiest logic, add tests, summarise.`

## Herramientas DevOps para UX (nota 11-DevOps-UX)
- PostHog (analytics + replay + feature flags) — prioridad 1
- Sentry (error tracking) — prioridad 2
- Lighthouse CI (performance) — prioridad 3
- OpenReplay/HyperDX (observabilidad) — prioridad 4

Ver [[00-Index]], [[03-Conventions]], [[09-Decisions]].
Tags: #workflow #cto #team #ruflo #improvement
