'use client'

import { createClient } from '@/lib/supabase/client'
import { capturePostHogEvent } from '@/lib/posthog'

/**
 * Evento de producto best-effort.
 *
 * Se emite en dos destinos independientes:
 * - `events` en Supabase (vía la vista `product_events`), para el embudo
 *   interno y consultas por usuario.
 * - PostHog (si `NEXT_PUBLIC_POSTHOG_KEY` está configurado), para analytics,
 *   session replay y feature flags.
 *
 * No debe romper ni bloquear el flujo del usuario: si falla la red o la
 * sesión, se ignora silenciosamente.
 */
export async function trackEvent(
  eventType: string,
  metadata?: Record<string, unknown>
): Promise<void> {
  // Analytics de producto primero: no depende de Supabase ni de la sesión.
  capturePostHogEvent(eventType, metadata)

  try {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return

    await supabase.from('product_events').insert({
      user_id: user.id,
      event_type: eventType,
      metadata: metadata ?? null,
    })
  } catch {
    // Telemetría no crítica: nunca interrumpir la experiencia del usuario.
  }
}
