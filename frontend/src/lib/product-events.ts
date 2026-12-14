'use client'

import { createClient } from '@/lib/supabase/client'
import { capturePostHogEvent } from '@/lib/posthog'

/**
 * Evento de producto best-effort.
 *
 * Se emite en dos destinos independientes:
 * - `events` (tabla canónica del embudo; `product_events` es solo la vista de
 *   compatibilidad), con RLS propia `events_insert_own`.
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

    // Insertar directo en `events` (tabla canónica) y no en la vista
    // `product_events`: en entornos sin la migración 20261123000000 la vista
    // no garantiza security_invoker y podría saltarse el RLS de la tabla.
    await supabase.from('events').insert({
      user_id: user.id,
      event_type: eventType,
      metadata: metadata ?? null,
    })
  } catch {
    // Telemetría no crítica: nunca interrumpir la experiencia del usuario.
  }
}
