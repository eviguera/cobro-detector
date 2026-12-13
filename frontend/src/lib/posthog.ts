'use client'

import type { PostHog } from 'posthog-js'

/**
 * Cliente de PostHog (analytics + session replay + feature flags).
 *
 * Reglas de este módulo:
 * - Sin `NEXT_PUBLIC_POSTHOG_KEY` es un no-op total: la app funciona igual y
 *   no se descarga el SDK (import dinámico).
 * - Nunca lanza: la telemetría es best-effort y no debe romper la UX.
 * - Los `NEXT_PUBLIC_*` deben leerse de forma estática para que Next los
 *   inlinee en el bundle del navegador.
 */
const POSTHOG_KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY
const POSTHOG_HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com'
// El session replay graba DOM: se desactiva con NEXT_PUBLIC_POSTHOG_SESSION_REPLAY=false.
const SESSION_REPLAY_ENABLED = process.env.NEXT_PUBLIC_POSTHOG_SESSION_REPLAY !== 'false'

let client: PostHog | null = null
let pendingInit: Promise<PostHog | null> | null = null

type FeatureFlagListener = () => void
const featureFlagListeners = new Set<FeatureFlagListener>()

function notifyFeatureFlagListeners(): void {
  for (const listener of Array.from(featureFlagListeners)) {
    try {
      listener()
    } catch {
      // Un listener roto no debe afectar al resto.
    }
  }
}

export function isPostHogConfigured(): boolean {
  return Boolean(POSTHOG_KEY)
}

export function isPostHogEnabled(): boolean {
  return Boolean(POSTHOG_KEY) && typeof window !== 'undefined'
}

export function getPostHogClient(): PostHog | null {
  return client
}

/**
 * Inicializa el SDK una sola vez. Devuelve `null` si no hay key o si estamos
 * en el servidor.
 */
export async function initPostHog(): Promise<PostHog | null> {
  if (!isPostHogEnabled()) return null
  if (client) return client
  if (pendingInit) return pendingInit

  pendingInit = (async () => {
    try {
      const { default: posthog } = await import('posthog-js')
      posthog.init(POSTHOG_KEY as string, {
        api_host: POSTHOG_HOST,
        // Los page views los emite PostHogProvider con el router de Next.
        capture_pageview: false,
        capture_pageleave: true,
        // Autocapture desactivado: preferimos eventos explícitos y menos ruido/PII.
        autocapture: false,
        person_profiles: 'identified_only',
        persistence: 'localStorage+cookie',
        cross_subdomain_cookie: false,
        disable_session_recording: !SESSION_REPLAY_ENABLED,
        session_recording: {
          // Datos financieros: enmascarar inputs y permitir excluir texto con data-ph-mask.
          maskAllInputs: true,
          maskTextSelector: '[data-ph-mask]',
        },
        loaded: (ph) => {
          // Los flags llegan después del arranque: avisar a los suscriptores
          // cada vez que PostHog los refresque.
          ph.onFeatureFlags(() => notifyFeatureFlagListeners())
          notifyFeatureFlagListeners()
        },
      })
      client = posthog
      return posthog
    } catch {
      client = null
      return null
    } finally {
      pendingInit = null
    }
  })()

  return pendingInit
}

/** Envía un evento si hay analytics configurado. No bloquea ni lanza. */
export function capturePostHogEvent(
  event: string,
  properties?: Record<string, unknown>
): void {
  if (!isPostHogEnabled()) return

  if (client) {
    try {
      client.capture(event, properties)
    } catch {
      // Best-effort.
    }
    return
  }

  void initPostHog().then((ph) => {
    try {
      ph?.capture(event, properties)
    } catch {
      // Best-effort.
    }
  })
}

/** Page view manual (el SDK tiene capture_pageview desactivado). */
export function capturePostHogPageView(path: string): void {
  if (!isPostHogEnabled() || typeof window === 'undefined') return
  const url = new URL(path, window.location.origin).toString()
  capturePostHogEvent('$pageview', { $current_url: url })
}

export function identifyPostHogUser(
  userId: string,
  properties?: Record<string, unknown>
): void {
  if (!isPostHogEnabled()) return

  const run = (ph: PostHog | null) => {
    try {
      ph?.identify(userId, properties)
    } catch {
      // Best-effort.
    }
  }

  if (client) {
    run(client)
    return
  }

  void initPostHog().then(run)
}

/** Limpia la identidad local (logout) para no atribuir eventos al usuario anterior. */
export function resetPostHogUser(): void {
  if (!isPostHogEnabled()) return

  const run = (ph: PostHog | null) => {
    try {
      ph?.reset()
    } catch {
      // Best-effort.
    }
  }

  if (client) {
    run(client)
    return
  }

  void initPostHog().then(run)
}

/**
 * Suscribe un listener a los cambios de feature flags. Devuelve la función
 * para desuscribirse (pensado para useSyncExternalStore).
 */
export function subscribeToFeatureFlags(listener: FeatureFlagListener): () => void {
  featureFlagListeners.add(listener)
  return () => {
    featureFlagListeners.delete(listener)
  }
}

/** Valor actual de un flag booleano; `defaultValue` mientras no haya cargado. */
export function isFeatureFlagEnabled(flag: string, defaultValue = false): boolean {
  if (!client) return defaultValue

  try {
    const value = client.isFeatureEnabled(flag)
    return typeof value === 'boolean' ? value : defaultValue
  } catch {
    return defaultValue
  }
}

/** Variante de un flag multivariante (A/B testing). */
export function getFeatureFlagVariant(flag: string): string | boolean | undefined {
  if (!client) return undefined

  try {
    return client.getFeatureFlag(flag)
  } catch {
    return undefined
  }
}

/** Fuerza una recarga de flags (útil tras un cambio de plan o de usuario). */
export function reloadFeatureFlags(): void {
  try {
    client?.reloadFeatureFlags()
  } catch {
    // Best-effort.
  }
}
