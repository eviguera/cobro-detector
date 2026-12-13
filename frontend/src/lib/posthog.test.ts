import {
  capturePostHogEvent,
  capturePostHogPageView,
  getFeatureFlagVariant,
  identifyPostHogUser,
  isFeatureFlagEnabled,
  isPostHogConfigured,
  resetPostHogUser,
  subscribeToFeatureFlags,
} from './posthog'

/**
 * Sin NEXT_PUBLIC_POSTHOG_KEY, el módulo debe ser un no-op seguro: es la
 * garantía de que analytics opcional nunca rompe la app ni en CI ni en prod
 * sin la variable configurada.
 */
describe('posthog sin NEXT_PUBLIC_POSTHOG_KEY', () => {
  it('no se considera configurado', () => {
    expect(isPostHogConfigured()).toBe(false)
  })

  it('capturePostHogEvent no lanza', () => {
    expect(() => capturePostHogEvent('analysis_completed', { findings: 2 })).not.toThrow()
  })

  it('capturePostHogPageView no lanza sin window', () => {
    expect(() => capturePostHogPageView('/dashboard')).not.toThrow()
  })

  it('identify/reset no lanzan', () => {
    expect(() => identifyPostHogUser('user-1', { email: 'a@b.cl' })).not.toThrow()
    expect(() => resetPostHogUser()).not.toThrow()
  })

  it('los flags caen al default', () => {
    expect(isFeatureFlagEnabled('onboarding-tour')).toBe(false)
    expect(isFeatureFlagEnabled('onboarding-tour', true)).toBe(true)
    expect(getFeatureFlagVariant('onboarding-tour')).toBeUndefined()
  })

  it('suscribirse y desuscribirse no lanza', () => {
    const listener = jest.fn()
    const unsubscribe = subscribeToFeatureFlags(listener)
    unsubscribe()
    expect(listener).not.toHaveBeenCalled()
  })
})
