import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

/**
 * Gate de UX para el "Análisis de ejemplo" (modo demo determinista).
 *
 * Reglas:
 * - No llama al motor de IA real (/v1/analyze), no consume créditos, no
 *   escribe en public.events.
 * - Banner demo visible y accesible.
 * - WCAG 2.0/2.1/2.2 A y AA; falla con severidad critical/serious.
 *
 * Solo corre si hay TEST_EMAIL / TEST_PASSWORD (CI secrets o .env.local).
 */

const EMAIL = process.env.TEST_EMAIL ?? ''
const PASSWORD = process.env.TEST_PASSWORD ?? ''
test.skip(!EMAIL || !PASSWORD, 'TEST_EMAIL / TEST_PASSWORD no configurados')

test.use({ baseURL: process.env.E2E_URL || 'http://localhost:3000' })

async function login(page: import('@playwright/test').Page) {
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: /Ingresa a tu cuenta/i })).toBeVisible()
  await page.locator('input[type="email"]').first().fill(EMAIL)
  await page.locator('input[type="password"]').first().fill(PASSWORD)
  await page.locator('button[type="submit"]').first().click()
  await page.waitForURL('**/dashboard', { timeout: 25000 })
}

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']
const BLOCKING = new Set(['critical', 'serious'])

test.describe('Análisis de ejemplo — modo demo', () => {
  test('abre el demo, muestra banner y no llama a /v1/analyze', async ({ page }) => {
    let analyzeCalls = 0
    await page.route('**/v1/analyze', (route) => {
      analyzeCalls += 1
      route.abort()
    })

    await login(page)
    await page.goto('/analisis')

    await expect(page.getByText(/Arrastra tu cartola aquí/i)).toBeVisible()

    await page.getByRole('button', { name: /Ver análisis de ejemplo/i }).click()

    await expect(
      page.getByRole('heading', { name: /Análisis de ejemplo/i })
    ).toBeVisible({ timeout: 15000 })
    await expect(page.getByText(/No se analizó ningún archivo tuyo/i)).toBeVisible()

    // El demo es 100% client-side: no debe llamar al motor de IA.
    await page.waitForTimeout(500)
    expect(analyzeCalls).toBe(0)

    // axe: 0 violaciones critical/serious en la vista demo.
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
    const blocking = results.violations.filter((v) => BLOCKING.has(v.impact ?? ''))
    expect(blocking, `Violaciones axe en vista demo:\n${blocking.map((v) => v.id).join(', ')}`).toEqual([])
  })

  test('vuelve a la subida real desde el demo', async ({ page }) => {
    await login(page)
    await page.goto('/analisis')

    await page.getByRole('button', { name: /Ver análisis de ejemplo/i }).click()
    await expect(page.getByRole('heading', { name: /Análisis de ejemplo/i })).toBeVisible({
      timeout: 15000,
    })

    await page.getByRole('button', { name: /Subir mi cartola/i }).click()
    await expect(page.getByText(/Arrastra tu cartola aquí/i)).toBeVisible({ timeout: 15000 })
  })
})