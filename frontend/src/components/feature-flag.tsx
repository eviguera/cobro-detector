'use client'

import type { ReactNode } from 'react'
import { useFeatureFlag } from '@/lib/use-feature-flag'

interface FeatureFlagProps {
  /** Nombre del flag en PostHog (usar FEATURE_FLAGS). */
  flag: string
  /** Valor cuando el flag no está disponible o está apagado. */
  fallback?: ReactNode
  /** Default mientras cargan los flags; permite rollouts 100% sin PostHog. */
  defaultValue?: boolean
  children: ReactNode
}

/**
 * Envuelve una mejora en un feature flag para poder hacer rollout gradual y
 * apagarla sin volver a desplegar.
 *
 * <FeatureFlag flag={FEATURE_FLAGS.ONBOARDING_TOUR} defaultValue>
 *   <NuevoOnboarding />
 * </FeatureFlag>
 */
export function FeatureFlag({
  flag,
  fallback = null,
  defaultValue = false,
  children,
}: FeatureFlagProps) {
  const enabled = useFeatureFlag(flag, defaultValue)
  return <>{enabled ? children : fallback}</>
}
