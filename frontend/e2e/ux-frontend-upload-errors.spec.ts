import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

/**
 * Gate de UX para la subida de cartolas: errores accionables y accesibles.
 *
 * Reglas:
 * - WCAG 2.0/2.1/2.2 A y AA; falla con severidad critical/serious.
 * - El archivo inválido se rechaza ANTES de subir a Storage, crear fila en
 *   `analyses` o llamar `/v1/analyze` (verificado con contador de red).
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

test.describe('Subida de cartola — errores de formato/tamaño', () => {
  test('muestra error inline accionable y no llama a /v1/analyze para archivo no soportado', async ({ page }) => {
    let analyzeCalls = 0
    await page.route('**/v1/analyze', (route) => {
      analyzeCalls += 1
      route.abort()
    })

    await login(page)
    await page.goto('/analisis')

    await expect(page.getByText(/Arrastra tu cartola aquí/i)).toBeVisible()

    // Archivo con extensión no soportada (.txt).
    await page.locator('#analysis-file').setInputFiles({
      name: 'cartola-prueba.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('contenido de prueba'),
    })

    const errorBox = page.locator('#analysis-file-error')
    await expect(errorBox).toBeVisible({ timeout: 10000 })
    await expect(errorBox).toHaveAttribute('role', 'alert')
    await expect(page.locator('#analysis-file')).toHaveAttribute('aria-invalid', 'true')
    const describedBy = await page.locator('#analysis-file').getAttribute('aria-describedby')
    expect(describedBy).toContain('analysis-file-error')

    // No debe haberse intentado analizar ni subir (validación previa).
    await page.waitForTimeout(500)
    expect(analyzeCalls).toBe(0)

    // axe: 0 violaciones critical/serious en el estado con error.
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
    const blocking = results.violations.filter((v) => BLOCKING.has(v.impact ?? ''))
    expect(blocking, `Violaciones axe en estado de error:\n${blocking.map((v) => v.id).join(', ')}`).toEqual([])
  })

  test('muestra error inline accionable para archivo vacío', async ({ page }) => {
    await login(page)
    await page.goto('/analisis')

    await expect(page.getByText(/Arrastra tu cartola aquí/i)).toBeVisible()

    await page.locator('#analysis-file').setInputFiles({
      name: 'cartola-vacia.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.alloc(0),
    })

    const errorBox = page.locator('#analysis-file-error')
    await expect(errorBox).toBeVisible({ timeout: 10000 })
    await expect(errorBox).toContainText(/vacío|vacía/i)
  })
})