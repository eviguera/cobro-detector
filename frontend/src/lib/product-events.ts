'use client'

import { createClient } from '@/lib/supabase/client'
import { capturePostHogEvent } from '@/lib/posthog'
import {
  buildEventRow,
  isFrontendEventName,
  sanitizeEventProperties,
  type FrontendEventName,
  type FrontendEventPayloads,
} from '@/domain/funnel-events'

/**
 * Evento de producto best-effort.
 *
 * Se emite en dos destinos independientes:
 * - `events` (tabla canónica del embudo; `product_events` es solo la vista de
 *   compatibilidad), con RLS propia `events_insert_own`
 *   (`WITH CHECK (auth.uid() = user_id)`) y GRANT SELECT, INSERT a
 *   `authenticated` en origin/main.
 * - PostHog (si `NEXT_PUBLIC_POSTHOG_KEY` está configurado), para analytics,
 *   session replay y feature flags.
 *
 * Reglas del helper:
 * - Solo acepta nombres y propiedades del catálogo (`src/domain/funnel-events.ts`).
 * - `user_id` sale exclusivamente de la sesión Supabase (`auth.getUser()`).
 * - Nunca lanza ni bloquea el flujo del usuario: si falla la red, la sesión o
 *   RLS, se registra un warning sin PII (solo nombre del evento y código de error)
 *   y la acción principal continúa.
 */
export async function trackEvent<E extends FrontendEventName>(
  eventType: E,
  metadata?: FrontendEventPayloads[E]
): Promise<void> {
  // Defensa runtime: un evento fuera del catálogo (p. ej. un nombre legacy de
  // servidor) no se emite ni a PostHog ni a Supabase.
  if (!isFrontendEventName(eventType)) {
    console.warn('[funnel-events] evento fuera del catálogo, ignorado', { event: String(eventType) })
    return
  }

  const safeMetadata = sanitizeEventProperties(
    eventType,
    metadata as Record<string, unknown> | undefined
  )

  try {
    capturePostHogEvent(eventType, safeMetadata)
  } catch {
    // PostHog es best-effort.
  }

  try {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user?.id) return

    const { error } = await supabase
      .from('events')
      .insert(buildEventRow(user.id, eventType, metadata))

    if (error) {
      // Solo código/tipo de error: nunca el payload ni datos del usuario.
      console.warn('[funnel-events] no se pudo guardar el evento', {
        event: eventType,
        code: error.code ?? 'unknown',
      })
    }
  } catch {
    // Telemetría no crítica: nunca interrumpir la experiencia del usuario.
  }
}
