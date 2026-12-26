import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { hasTestCredentials, login, MISSING_CREDENTIALS } from './helpers/auth'

/**
 * E2E de UX de reporte/carta (Item 17, autorización CTO: archivo ux-frontend-*.spec.ts).
 *
 * Reglas estrictas:
 * - Requiere TEST_EMAIL / TEST_PASSWORD (si faltan, se salta limpio en CI).
 * - NUNCA ejecuta un análisis real ni llama a /v1/analyze (se bloquea por red).
 * - Los inserts a `public.events` se interceptan en el navegador para medirlos en
 *   memoria SIN contaminar las métricas reales del funnel ni escribir filas sintéticas.
 * - axe WCAG 2.0/2.1/2.2 A y AA estricto en critical/serious (sin allowlist).
 */

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']
const BLOCKING = new Set(['critical', 'serious'])

interface CapturedEvent {
  event_type: string
  metadata?: Record<string, unknown>
}

async function guardBackendAndCaptureEvents(page: Page, captured: CapturedEvent[]) {
  // Bloquea cualquier llamada real al motor: imposible consumir crédito o llamar IA.
  await page.route('**/v1/analyze', (route) => route.abort('blocked'))
  // Intercepta inserts de telemetría: se verifican en memoria sin tocar public.events.
  await page.route('**/rest/v1/events*', async (route) => {
    if (route.request().method() !== 'POST') {
      return route.continue()
    }
    const body = route.request().postDataJSON() as CapturedEvent | CapturedEvent[] | null
    if (Array.isArray(body)) captured.push(...body)
    else if (body) captured.push(body)
    return route.fulfill({ status: 201, body: '' })
  })
  // Intercepta cualquier creación de preferencia de pago: jamás crea cobros reales.
  await page.route('**/v1/unlock', (route) => route.abort('blocked'))
}

async function disableOnboardingAndLogin(page: Page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('cobro-detector-onboarding-done', 'true')
    } catch {
      // ignore
    }
  })
  await login(page)
}

async function historyCandidateHrefs(page: Page, limit = 8): Promise<string[]> {
  await page.goto('/historial')
  await expect(page.getByRole('heading', { name: /Mis cartolas/i })).toBeVisible({ timeout: 20000 })
  const hrefs = await page.locator('a[href*="/historial/"]').evaluateAll((anchors) =>
    anchors.map((a) => a.getAttribute('href') ?? '')
  )
  const unique = Array.from(new Set(hrefs.filter((h) => /^\/historial\/[0-9a-f-]{8,}$/i.test(h))))
  return unique.slice(0, limit)
}

/** Encuentra un expediente desbloqueado existente (sin crear análisis ni gastar créditos). */
async function findUnlockedReport(page: Page, preferFindings: boolean): Promise<string | null> {
  const hrefs = await historyCandidateHrefs(page)
  for (const href of hrefs) {
    await page.goto(href)
    const unlockedTabs = await page.getByRole('tab', { name: /Hallazgos/i }).count()
    if (unlockedTabs === 0) continue
    if (preferFindings) {
      const btn = page.getByRole('button', { name: /Descargar carta \([1-9]\d*\)/i })
      if ((await btn.count()) > 0) return href
    } else {
      return href
    }
  }
  return null
}

async function expectZeroBlockingAxe(page: Page, label: string) {
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  await page.waitForTimeout(650) // fin de animación fade-in: medir contraste en estado estable
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  const blocking = results.violations.filter((v) => BLOCKING.has(v.impact ?? ''))
  expect(
    blocking,
    `Violaciones axe (${label}):\n` +
      blocking.map((v) => `  [${v.impact}] ${v.id} → ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`).join('\n')
  ).toEqual([])
}

test.describe('UX de reporte y carta (Item 17)', () => {
  test.skip(!hasTestCredentials, MISSING_CREDENTIALS)

  test('resumen ejecutivo y CTA de descarga arriba del fold, clicables y con report_viewed real (axe strict)', async ({ page }) => {
    const captured: CapturedEvent[] = []
    await guardBackendAndCaptureEvents(page, captured)
    await disableOnboardingAndLogin(page)

    const href = await findUnlockedReport(page, false)
    test.skip(!href, 'La cuenta E2E no tiene un reporte desbloqueado existente (no se crean análisis que gasten créditos)')

    captured.length = 0
    await page.goto(href as string)
    await expect(page.getByRole('tab', { name: /Hallazgos/i })).toBeVisible({ timeout: 20000 })
    await expect(page.getByText('Monto recuperable').first()).toBeVisible()
    await expect(page.getByText('Diagnóstico')).toBeVisible()

    const downloadCta = page.getByRole('button', { name: /Descargar carta \(/i }).or(page.getByRole('button', { name: /Descargar informe de revisión/i })).first()
    await expect(downloadCta).toBeVisible()

    // Arriba del fold: totalmente dentro del viewport y clickeable (hit target sin BottomNav encima).
    const box = await downloadCta.boundingBox()
    expect(box).not.toBeNull()
    const viewport = page.viewportSize()
    expect(box!.y).toBeGreaterThanOrEqual(0)
    expect(box!.y + box!.height).toBeLessThanOrEqual((viewport?.height ?? 720) - 56)
    await downloadCta.click({ trial: true })

    // Sin IDs duplicados en el documento (selector de formato usa useId).
    const duplicateIds = await page.evaluate(() => {
      const ids = Array.from(document.querySelectorAll('[id]')).map((el) => el.id)
      return ids.filter((id, index) => ids.indexOf(id) !== index)
    })
    expect(duplicateIds).toEqual([])

    // PR #33: report_viewed solo en reporte desbloqueado, capturado sin escribir en DB.
    await expect.poll(() => captured.filter((e) => e.event_type === 'report_viewed').length).toBeGreaterThanOrEqual(1)
    const viewEvent = captured.find((e) => e.event_type === 'report_viewed')
    expect(Object.keys(viewEvent?.metadata ?? {})).toEqual(['analysis_id'])

    await expectZeroBlockingAxe(page, 'expediente desbloqueado')
  })

  test('descarga real PDF/DOCX con confirmación inline y emisión exacta de eventos tras éxito', async ({ page }) => {
    const captured: CapturedEvent[] = []
    await guardBackendAndCaptureEvents(page, captured)
    await disableOnboardingAndLogin(page)

    const href = await findUnlockedReport(page, true)
    test.skip(!href, 'Sin reporte desbloqueado con hallazgos en la cuenta E2E (omitido sin gastar créditos)')

    await page.goto(href as string)
    await expect(page.getByRole('tab', { name: /Hallazgos/i })).toBeVisible({ timeout: 20000 })
    captured.length = 0

    const pdfButton = page.getByRole('button', { name: /Descargar carta \([1-9]\d*\)/i }).first()
    const [pdfDownload] = await Promise.all([page.waitForEvent('download'), pdfButton.click()])
    expect(pdfDownload.suggestedFilename()).toMatch(/\.pdf$/i)
    await expect(page.getByRole('status').filter({ hasText: 'Descarga iniciada' }).first()).toBeVisible()

    await expect.poll(() => captured.filter((e) => e.event_type === 'report_downloaded').length).toBe(1)
    expect(captured.filter((e) => e.event_type === 'claim_letter_generated')).toHaveLength(1)
    expect(captured.every((e) => JSON.stringify(e.metadata ?? {}).indexOf('file_name') === -1)).toBe(true)

    // Cambio de formato a Word y descarga real DOCX.
    await page.getByLabel(/Formato del reporte/i).first().selectOption('docx')
    const [docxDownload] = await Promise.all([page.waitForEvent('download'), pdfButton.click()])
    expect(docxDownload.suggestedFilename()).toMatch(/\.docx$/i)
    await expect
      .poll(() => captured.filter((e) => e.event_type === 'report_downloaded' && e.metadata?.format === 'docx').length)
      .toBe(1)

    await expectZeroBlockingAxe(page, 'expediente tras descarga exitosa')
  })

  test('fallo de generación: error inline role="alert" persistente, sin redirección ni eventos falsos, y Reintentar funciona', async ({ page }) => {
    const captured: CapturedEvent[] = []
    await guardBackendAndCaptureEvents(page, captured)
    await disableOnboardingAndLogin(page)

    const href = await findUnlockedReport(page, true)
    test.skip(!href, 'Sin reporte desbloqueado con hallazgos en la cuenta E2E (omitido sin gastar créditos)')

    await page.goto(href as string)
    await expect(page.getByRole('tab', { name: /Hallazgos/i })).toBeVisible({ timeout: 20000 })
    const button = page.getByRole('button', { name: /Descargar carta \([1-9]\d*\)/i }).first()
    await expect(button).toBeVisible()
    await page.waitForTimeout(500)
    captured.length = 0

    // Fuerza fallo en la primera creación del Blob URL; el reintento usa la función real.
    await page.evaluate(() => {
      const original = URL.createObjectURL.bind(URL)
      let shouldFail = true
      URL.createObjectURL = ((obj: Blob | MediaSource) => {
        if (shouldFail) {
          shouldFail = false
          throw new Error('forced generation failure for E2E')
        }
        return original(obj)
      }) as typeof URL.createObjectURL
    })

    const urlBefore = page.url()
    await button.click()

    const alert = page.getByRole('alert').filter({ hasText: 'Error al generar el documento' })
    await expect(alert).toBeVisible()
    await expect(alert).toContainText(/Reintentar|reintenta/i)
    expect(page.url()).toBe(urlBefore)

    // Espera ventana mayor al ciclo de telemetría: el fallo no emitió eventos de éxito.
    await page.waitForTimeout(700)
    expect(captured.filter((e) => e.event_type === 'report_downloaded' || e.event_type === 'claim_letter_generated')).toHaveLength(0)

    await expectZeroBlockingAxe(page, 'expediente error inline descarga')

    const [retryDownload] = await Promise.all([page.waitForEvent('download'), alert.getByRole('button', { name: /Reintentar descarga/i }).click()])
    expect(retryDownload.suggestedFilename()).toMatch(/\.pdf$/i)
    await expect(page.getByRole('status').filter({ hasText: 'Descarga iniciada' }).first()).toBeVisible()
    await expect(page.getByRole('alert').filter({ hasText: 'Error al generar el documento' })).toHaveCount(0)
  })

  test('paywall (si existe reporte bloqueado): CTA transparente sin dark patterns, error inline y sin report_viewed', async ({ page }) => {
    const captured: CapturedEvent[] = []
    await guardBackendAndCaptureEvents(page, captured)
    await disableOnboardingAndLogin(page)

    const hrefs = await historyCandidateHrefs(page)
    let paywallHref: string | null = null
    for (const href of hrefs) {
      await page.goto(href)
      const unlockBtn = page.getByRole('button', { name: /Pagar .* con MercadoPago/i })
      if ((await unlockBtn.count()) > 0) {
        paywallHref = href
        break
      }
    }
    test.skip(!paywallHref, 'La cuenta E2E no tiene reportes bloqueados en paywall (omitido sin forzar estados)')

    captured.length = 0
    await page.goto(paywallHref as string)
    await expect(page.getByRole('heading', { name: /Reporte listo para desbloquear/i })).toBeVisible({ timeout: 20000 })
    await expect(page.getByText(/Pago único .* Sin suscripción/i)).toBeVisible()

    // Sin dark patterns ni vista de reporte registrada mientras está bloqueado.
    await page.waitForTimeout(600)
    expect(captured.filter((e) => e.event_type === 'report_viewed')).toHaveLength(0)
    expect(page.getByRole('button', { name: /Descargar carta/i })).toHaveCount(0)

    const payButton = page.getByRole('button', { name: /Pagar .* con MercadoPago/i })
    await expect(payButton).toBeVisible()
    const box = await payButton.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.y + box!.height).toBeLessThanOrEqual((page.viewportSize()?.height ?? 720) - 56)

    await expectZeroBlockingAxe(page, 'paywall')

    // Fuerza fallo controlado del endpoint de desbloqueo (mockeado, sin MercadoPago real).
    await page.unroute('**/v1/unlock')
    await page.route('**/v1/unlock', (route) =>
      route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'mocked payment failure' }) })
    )
    await payButton.click()

    const alert = page.getByRole('alert').filter({ hasText: 'No pudimos iniciar el pago' })
    await expect(alert).toBeVisible()
    expect(page.url()).toContain('/historial/')
    await expect(alert.getByRole('button', { name: /Reintentar pago/i })).toBeVisible()
    await expectZeroBlockingAxe(page, 'paywall error inline')
  })
})
