'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import {
  capturePostHogPageView,
  identifyPostHogUser,
  initPostHog,
  isPostHogConfigured,
  resetPostHogUser,
} from '@/lib/posthog'
import { createClient } from '@/lib/supabase/client'

/**
 * Arranca PostHog en el cliente: init, page views (router de Next), identidad
 * del usuario autenticado y reset en logout.
 *
 * Sin NEXT_PUBLIC_POSTHOG_KEY no hace nada (ni siquiera descarga el SDK).
 */
export function PostHogProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()

  useEffect(() => {
    if (!isPostHogConfigured()) return

    let cancelled = false

    void (async () => {
      const ph = await initPostHog()
      if (!ph || cancelled) return

      // Identificar al usuario logueado (best-effort: en páginas públicas no
      // hay sesión y Supabase puede no estar disponible en local).
      try {
        const supabase = createClient()
        const {
          data: { user },
        } = await supabase.auth.getUser()
        if (user && !cancelled) {
          identifyPostHogUser(user.id, { email: user.email })
        }
      } catch {
        // Sin sesión/Supabase: seguimos con analytics anónimo.
      }
    })()

    return () => {
      cancelled = true
    }
  }, [])

  // Mantener la identidad sincronizada con login/logout sin recargar.
  useEffect(() => {
    if (!isPostHogConfigured()) return

    let subscription: { unsubscribe: () => void } | undefined

    try {
      const supabase = createClient()
      const { data } = supabase.auth.onAuthStateChange((event, session) => {
        if (event === 'SIGNED_OUT') {
          resetPostHogUser()
          return
        }
        if (session?.user) {
          identifyPostHogUser(session.user.id, { email: session.user.email })
        }
      })
      subscription = data.subscription
    } catch {
      // Sin cliente de Supabase no hay nada que sincronizar.
    }

    return () => subscription?.unsubscribe()
  }, [])

  useEffect(() => {
    capturePostHogPageView(pathname)
  }, [pathname])

  return <>{children}</>
}
