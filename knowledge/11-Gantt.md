# CobroDetector — Carta Gantt y Bitácora de Avances

> **Proyecto:** cobro-detector (SaaS que detecta cobros indebidos en cartolas bancarias)
> **Owner:** Eduardo Viguera
> **Inicio del plan:** 2026-12-09
> **Horizonte:** 90 días (≈ hasta 2027-03-09)
> **Fuentes:** `docs/INCUBADORA_ESTRATEGIA.md` (plan 30-60-90), `docs/PLAN_MEJORA_VISUAL_FUNCIONAL.md` (backlog RICE)
> **Última actualización:** 2026-12-09
> **App para documentar avances:** Obsidian (esta vault) — archivo canónico `knowledge/11-Gantt.md`

---

## Cómo usar este documento

1. **Visualizar el Gantt:** el bloque Mermaid se renderiza en GitHub, Obsidian y la mayoría de editores Markdown.
2. **Documentar avances:** agrega una fila en la **Bitácora de avances** al final, con fecha, qué se hizo, evidencia (commit/PR/link) y quién lo hizo.
3. **Actualizar el Gantt:** al completar una tarea, cambia su estado a `done` y (opcional) ajusta fechas; marca los hitos completados. Usa `active` para tareas en curso y `crit` para bloqueantes.
4. **Estados:** `done` = completado, `active` = en curso, `crit` = crítico/bloqueante, sin estado = pendiente.
5. **Regla de honestidad:** solo marcar `done` con evidencia (commit, test verde, métrica medida). No inflar avances.

---

## Carta Gantt (Mermaid)

```mermaid
gantt
    title CobroDetector - Plan 90 dias + backlog (RICE)
    dateFormat YYYY-MM-DD
    axisFormat %d/%m
    tickInterval 1week

    section Fase 0 - Medir y estabilizar (D0-30)
    Instrumentacion funnel + dashboard (RICE 200)   :crit, inst, 2026-12-09, 10d
    Benchmark etiquetado por banco (RICE 112)       :bench, 2026-12-11, 12d
    Activacion y TTFV menor a 10 min (RICE 142)     :act, 2026-12-14, 8d
    Estabilizacion demo y produccion (RICE 180)     :stab, 2026-12-09, 10d
    Materiales aplicacion y demo day (RICE 187)     :mats, 2026-12-16, 7d
    Primeros pilotos 5 a 10 pymes (RICE 86)        :pilots, 2026-12-14, 20d

    section Fase 1 - Traccion y conversion (D31-60)
    Validar propuesta de valor                     :val, 2027-01-09, 14d
    Señales de revenue y pricing                   :rev, 2027-01-09, 14d
    Traccion verificable 20 a 50 analisis           :trac, 2027-01-09, 21d
    Tracking outcome de reclamo (RICE 126)          :claim, 2027-01-12, 8d
    Hardening y confianza (RICE 90)                :hard, 2027-01-19, 10d
    Demo demo-day ready                            :demo, 2027-01-26, 10d

    section Fase 2 - Repeticion y aplicacion (D61-90)
    Retencion y repeticion                          :ret, 2027-02-08, 14d
    Unit economics y foco                          :ue, 2027-02-08, 10d
    Experimentos canal contador y gremio (RICE 70)  :chan, 2027-02-15, 14d
    Mejora de precision por banco (RICE 67)        :prec, 2027-02-15, 14d
    Cierre de readiness y aplicaciones              :close, 2027-02-22, 14d

    section Hitos
    H1 Funnel instrumentado                        :milestone, h1, 2026-12-19, 0d
    H2 Benchmark inicial                           :milestone, h2, 2026-12-21, 0d
    H3 Demo estable                                :milestone, h3, 2026-12-19, 0d
    H4 Primeros pilotos                            :milestone, h4, 2027-01-03, 0d
    H5 Demo day ready                              :milestone, h5, 2027-02-05, 0d
    H6 Aplicaciones enviadas                       :milestone, h6, 2027-03-08, 0d
    H7 Fin de los 90 dias                          :milestone, h7, 2027-03-09, 0d
```

---

## Línea base ya completada (no en el Gantt, referencia)

| Área | Estado | Evidencia |
|---|---|---|
| Rediseño v2 (0 violaciones axe WCAG 2.2 AA en flujos clave) | ✅ | `docs/PLAN_MEJORA_VISUAL_FUNCIONAL.md` |
| Motor de análisis (reglas + IA, dedup, fallback determinístico) | ✅ | `npm run benchmark` (6 casos, precision/recall/F1 100%) |
| E2E real (10 movimientos → 4 hallazgos → $113.500) | ✅ | Playwright local-smoke + analysis-async verdes |
| Telemetría de embudo (`product_events`) | ✅ | `analysis_started/completed/failed`, `report_downloaded`, `claim_status_changed` |
| Seguimiento de reclamo (`claim_tracking`) | ✅ | carta → enviada → respuesta → CMF, alerta 10 días hábiles |
| Feedback "No corresponde" por hallazgo | ✅ | `anomaly_feedback` + RLS + UI |
| Health check multi-servicio | ✅ | Supabase + Redis + Groq (opcional) |
| Canales de reclamo por banco (9 bancos) | ✅ | en carta y plan |
| Recordatorio automático por email (10 días hábiles) | ✅ | `POST /v1/claim-reminders/run` en notification-svc |
| Knowledge vault (Obsidian) + AGENTS.md | ✅ | `knowledge/00-Index.md` |
| Estrategia de incubadora (shortlist, narrativa, métricas) | ✅ | `docs/INCUBADORA_ESTRATEGIA.md` |

---

## Tabla de tareas del backlog (con RICE y owner)

| Pri | Tarea | RICE | Owner | Inicio | Fin | Estado |
|---:|---|---:|---|---|---|---|
| 1 | Instrumentación de funnel y dashboard | 200 | E,P | 2026-12-09 | 2026-12-19 | pendiente |
| 3 | Estabilización de demo/producción (health, secretos, deploy, plan B) | 180 | E,F | 2026-12-09 | 2026-12-19 | pendiente |
| 7 | Materiales de aplicación y demo day (deck, data room, guion) | 187 | F,P | 2026-12-16 | 2026-12-23 | pendiente |
| 2 | Set de benchmark etiquetado + precision/recall/FP por banco | 112 | P,E | 2026-12-11 | 2026-12-23 | pendiente |
| 4 | Optimizar activación/TTFV (onboarding, muestra, errores de formato) | 142 | P,E | 2026-12-14 | 2026-12-22 | pendiente |
| 5 | Tracking de outcome de reclamo (descargó → envió → respondió/recuperó) | 126 | P,E | 2027-01-12 | 2027-01-20 | pendiente |
| 6 | Programa de pilotos (20-50 análisis) + 3-5 testimonios verificables | 86 | F,G | 2026-12-14 | 2027-01-03 | pendiente |
| 8 | Hardening y confianza (auditoría seguridad/BD, RLS/RPC, paywall cloud) | 90 | E | 2027-01-19 | 2027-01-29 | pendiente |
| 9 | Experimentos de canal contador/gremio (ICP, scripts, CAC) | 70 | F,G | 2027-02-15 | 2027-03-01 | pendiente |
| 10 | Mejora de precisión por banco/formato (parsers/reglas por FP) | 67 | E,P | 2027-02-15 | 2027-03-01 | pendiente |

Leyenda de owners: **F** Founder/CEO · **P** Product · **E** Eng · **G** Growth.

---

## Hitos y criterios de éxito

| Hito | Fecha objetivo | Criterio de éxito (medible) |
|---|---|---|
| H1 Funnel instrumentado | 2026-12-19 | 100% eventos críticos trazando + 1 dashboard operativo |
| H2 Benchmark inicial | 2026-12-21 | Tabla de precision/recall/FP por banco + top causas de FP |
| H3 Demo estable | 2026-12-19 | Demo corre 3 veces sin fallos + runbook + plan B |
| H4 Primeros pilotos | 2027-01-03 | 10-20 análisis reales + ≥2 testimonios/casos con permiso |
| H5 Demo day ready | 2027-02-05 | Guion 3-5 min ensayado + 0 fallos en 5 corridas + métricas en lámina |
| H6 Aplicaciones enviadas | 2027-03-08 | ≥1-2 postulaciones de alta prioridad enviadas con evidencia |
| H7 Fin de los 90 días | 2027-03-09 | Paquete de aplicación completo + backlog priorizado post-feedback |

---

## Métricas north-star (a medir semanalmente)

| Métrica | Target early-stage (30-90 días) | Cómo se mide |
|---|---|---|
| Activación (primer análisis con resultado) | 40-60% de signups que suben archivo | `analysis_completed` con `is_first=true` |
| TTFV (desde upload a primer hallazgo) | <10 min | timestamp diff |
| % reportes descargados (con hallazgos) | 30-50% inicial → 60%+ | `report_downloaded` / `analysis_completed_with_findings` |
| Conversión a reclamo | 20-40% de quienes descargan | `claim_status_changed` + encuesta |
| Repeat usage (≥2 análisis en 60-90 días) | 20-30% en pilotos | distinct `analysis_completed` por `user_id` |
| Conversión free → pago | 5-15% de activados | `payment_succeeded` / usuarios elegibles |
| Precisión (precision en set etiquetado) | >90% | benchmark por banco |
| Falsos positivos reportados | <10% | feedback "no corresponde" |
| Monto recuperable detectado vs recuperado real | validar ≥5 casos | suma `amount_recoverable` vs confirmación usuario |

---

## Convocatorias de incubadoras (deadlines a verificar)

| Programa | Encaje | Acción inmediata |
|---|---|---|
| Start-Up Chile (CORFO) — BIG (Build/Ignite/Growth) | Mejor fit (equity-free, Chile) | Verificar estado/fechas de la convocatoria vigente; ventana reportada muy ajustada |
| Imagine Lab | Pilotos con comercios/contadores | Verificar convocatoria activa y foco fintech |
| Magical Startups | Acompañamiento temprano | Verificar equity/fee y calendario |
| Platanus Ventures | Pre-seed con tracción | Meta aspiracional (requiere métricas) |
| Aceleradoras universitarias (Incuba UC, UDD, Chrysalis) | Pilotos y credibilidad local | Verificar convocatoria y encaje sectorial |
| 500 Global / LatAm | Escala regional | Meta tras validar Chile |
| Y Combinator | Aspiracional | Meta con métricas y loop de crecimiento |

> **Regla:** verificar siempre en el sitio oficial antes de aplicar. No comunicar claims no validados.

---

## Bitácora de avances (documentar aquí)

Formato: `| Fecha | Avance | Evidencia | Quién |`

| Fecha | Avance | Evidencia | Quién |
|---|---|---|---|
| 2026-12-09 | Creación de la carta Gantt y bitácora de avances para cobro-detector | `knowledge/11-Gantt.md` (este archivo) | secretario |
| 2026-12-09 | Estrategia de incubadora documentada (plan 30-60-90, shortlist, métricas, backlog RICE) | `docs/INCUBADORA_ESTRATEGIA.md` | product-manager |
| 2026-12-09 | Plan de mejora v2 (rediseño, motor, E2E, telemetría, reclamos) | `frontend/docs/superpowers/specs/2026-11-08-plan-mejora-v2.md` | equipo |

> Agrega nuevas filas arriba (más reciente primero) con fecha, avance concreto, evidencia (commit SHA, PR #, link, captura) y quién lo hizo.

---

## Notas de mantenimiento

- Al completar una tarea del backlog, actualizar la fila correspondiente en "Tabla de tareas del backlog" (Estado → `done` con fecha) y, si aplica, moverla a "Línea base ya completada".
- Al cerrar un hito, registrar la fecha real en "Hitos y criterios de éxito" y anotar desviaciones respecto al plan.
- Si cambian los deadlines de incubadoras, actualizar la sección "Convocatorias" y re-planificar el Gantt.
- Para sincronizar con GitHub/Obsidian: este archivo es la fuente canónica (`knowledge/11-Gantt.md`). Si se necesita una copia en `docs/` para GitHub, copiar este archivo a `docs/GANTT.md` (mantener sincronizados manualmente).
```

path">
/Users/eduardoviguera/orca/cobro-detector/docs/GANTT.md