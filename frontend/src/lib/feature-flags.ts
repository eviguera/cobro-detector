/**
 * Nombres canónicos de los feature flags (PostHog).
 *
 * Convención: crear el flag en PostHog con el mismo nombre y definir su
 * default aquí. Si PostHog no está configurado o el flag no existe, se usa el
 * default (`fallback`), así el rollout gradual funciona sin tocar código.
 */
export const FEATURE_FLAGS = {
  /** Onboarding tour del dashboard (rollout gradual de cambios del tour). */
  ONBOARDING_TOUR: 'onboarding-tour',
} as const

export type FeatureFlagName = (typeof FEATURE_FLAGS)[keyof typeof FEATURE_FLAGS]
