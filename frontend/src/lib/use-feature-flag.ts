'use client'

import { useSyncExternalStore } from 'react'
import { isFeatureFlagEnabled, subscribeToFeatureFlags } from '@/lib/posthog'

/**
 * Lee un feature flag de PostHog sin causar mismatch de hidratación.
 *
 * - Servidor y primera render del cliente: `defaultValue`.
 * - Tras cargar los flags, se actualiza solo vía useSyncExternalStore.
 * - Sin PostHog configurado devuelve siempre `defaultValue`.
 */
export function useFeatureFlag(flag: string, defaultValue = false): boolean {
  return useSyncExternalStore(
    subscribeToFeatureFlags,
    () => isFeatureFlagEnabled(flag, defaultValue),
    () => defaultValue
  )
}
