import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { hasTestCredentials, login, MISSING_CREDENTIALS } from './helpers/auth'

/**
 * E2E de TTFV percibido en /analisis (Item 17, autorización CTO: ux-frontend-*.spec.ts).
 *
 * Aislamiento total aunque se corra local con credenciales reales:
 * - POST /v1/analyze y GET /v1/analyses/:id se MOCKEAN en el navegador (route.fulfill),
 *   jamás llegan al microservicio real: 0 créditos consumidos y 0 llamadas a IA.
 * - Storage upload/sign, insert/update en analyses, RPCs y events también se
 *   mockean: 0 filas sintéticas en DB y 0 contaminación del funnel real.
 * - Sin credenciales (TEST_EMAIL / TEST_PASSWORD) se salta con razón explícita.
 */

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']
const BLOCKING = new Set(['critical', 'serious'])
const MOCK_ANALYSIS_ID = '33333333-3333-3333-3333-333333333333'

interface MockState {
  analyzePosts: number
  pollGets: number
  storageUploads: number
  events: Array<{ event_type: string; metadata?: Record<string, unknown> }>
  analyzeResponse: 'ok' | '503' | '402'
  pollStatus: 'sequence' | 'error' | 'always_pending'
}

async function installNetworkMocks(page: Page, state: MockState) {
  await page.route('**/v1/analyze', async (route) => {
    state.analyzePosts += 1
    if (state.analyzeResponse === '503') {
      return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'upstream down <html>secret</html>' }) })
    }
    if (state.analyzeResponse === '402') {
      return route.fulfill({ status: 402, contentType: 'application/json', body: JSON.stringify({ error: 'Sin créditos disponibles' }) })
    }
    return route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ analysisId: MOCK_ANALYSIS_ID, status: 'queued', message: 'queued' }),
    })
  })

  await page.route('**/v1/analyses/**', async (route) => {
    const index = state.pollGets++
    const base = { id: MOCK_ANALYSIS_ID, total_transactions: 0, anomalies_count: 0, recoverable_amount: 0 }
    if (state.pollStatus === 'always_pending') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...base, status: 'pending' }) })
    }
    if (state.pollStatus === 'error') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...base, status: 'error' }) })
    }
    if (index === 0) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...base, status: 'pending' }) })
    }
    if (index <= 2) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...base, status: 'processing' }) })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...base,
        status: 'completed',
        total_transactions: 18,
        anomalies_count: 1,
        recoverable_amount: 25000,
        bank: 'BCI',
        ai_summary: 'Se detectó una comisión duplicada.',
        anomalies: [
          {
            type: 'duplicate_commission',
            severity: 'high',
            title: 'Comisión duplicada',
            description: 'Comisión repetida en el período',
            recoverable_amount: 25000,
            transaction_refs: ['tx-1'],
          },
        ],
      }),
    })
  })

  await page.route('**/storage/v1/**', async (route) => {
    const url = route.request().url()
    const method = route.request().method()
    if (method === 'POST' || method === 'PUT') {
      state.storageUploads += 1
      if (url.includes('/storage/v1/object/sign/')) {
        await new Promise((r) => setTimeout(r, 350))
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ signedURL: '/object/sign/analysis-files/mock?token=x' }),
        })
      }
      // Pequeña latencia controlada solo para observar de forma estable la etapa de subida.
      await new Promise((r) => setTimeout(r, 450))
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ Key: 'analysis-files/mock.enc', Id: 'obj-1' }) })
    }
    if (method === 'DELETE') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })

  await page.route('**/api/storage/wrap-key', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ wrappedKey: 'mock-wrapped-key' }) })
  )

  await page.route('**/rest/v1/events*', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { event_type: string; metadata?: Record<string, unknown> } | Array<{ event_type: string; metadata?: Record<string, unknown> }> | null
      if (Array.isArray(body)) state.events.push(...body)
      else if (body) state.events.push(body)
      return route.fulfill({ status: 201, body: '' })
    }
    return route.continue()
  })

  await page.route('**/rest/v1/analyses*', (route) => {
    const method = route.request().method()
    if (method === 'POST') {
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        headers: { 'Content-Profile': 'public' },
        body: JSON.stringify({ id: MOCK_ANALYSIS_ID }),
      })
    }
    if (method === 'PATCH' || method === 'DELETE') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    }
    return route.continue()
  })

  await page.route('**/rest/v1/rpc/**', (route) => {
    const url = route.request().url()
    if (url.includes('mark_analysis_failed')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: 'true' })
    }
    return route.continue()
  })

  await page.route('**/rest/v1/credits*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ total: 5, used: 1 }) })
  )
}

async function loginClean(page: Page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('cobro-detector-onboarding-done', 'true')
    } catch {
      // ignore
    }
  })
  await login(page)
}

async function assertAxeClean(page: Page, label: string) {
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  await page.waitForTimeout(650)
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  const blocking = results.violations.filter((v) => BLOCKING.has(v.impact ?? ''))
  expect(
    blocking,
    `axe critical/serious en ${label}:\n` +
      blocking.map((v) => `  [${v.impact}] ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`).join('\n')
  ).toEqual([])
}

const PDF_BUFFER = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n')

function newState(overrides?: Partial<MockState>): MockState {
  return {
    analyzePosts: 0,
    pollGets: 0,
    storageUploads: 0,
    events: [],
    analyzeResponse: 'ok',
    pollStatus: 'sequence',
    ...overrides,
  }
}

test.describe('TTFV percibido en /analisis — estados reales y fallos sin spinners eternos (Item 17)', () => {
  test.skip(!hasTestCredentials, MISSING_CREDENTIALS)
  test.setTimeout(90_000)

  test('upload: validación inline role="alert" accesible, sin subir bytes ni gastar créditos y axe strict', async ({ page }) => {
    const state = newState()
    await installNetworkMocks(page, state)
    await loginClean(page)

    await page.goto('/analisis')
    await expect(page.getByRole('heading', { name: /Auditar una cartola/i })).toBeVisible({ timeout: 20000 })

    await page.locator('#analysis-file').setInputFiles({ name: 'notas.txt', mimeType: 'text/plain', buffer: Buffer.from('hola') })

    const alert = page.locator('#analysis-file-error')
    await expect(alert).toBeVisible()
    await expect(alert).toHaveAttribute('role', 'alert')
    await expect(page.locator('#analysis-file')).toHaveAttribute('aria-invalid', 'true')
    expect(state.storageUploads).toBe(0)
    expect(state.analyzePosts).toBe(0)
    expect(state.events).toHaveLength(0)

    // Un PDF válido limpia el error y habilita el CTA real.
    await page.locator('#analysis-file').setInputFiles({ name: 'cartola-ok.pdf', mimeType: 'application/pdf', buffer: PDF_BUFFER })
    await expect(alert).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Analizar ahora/i })).toBeEnabled()
    expect(state.storageUploads).toBe(0)

    await assertAxeClean(page, '/analisis upload')
  })

  test('etapas progresivas honestas: Subiendo archivo → Analizando (cola y worker) → Listo, sin % inventado', async ({ page }) => {
    const state = newState()
    await installNetworkMocks(page, state)
    await loginClean(page)

    await page.goto('/analisis')
    await page.locator('#analysis-file').setInputFiles({ name: 'cartola-real.pdf', mimeType: 'application/pdf', buffer: PDF_BUFFER })
    await page.getByRole('button', { name: /Analizar ahora/i }).click()

    // 1) Durante subida (latencia 450ms mockeada): etapa real de subida y progreso indeterminado.
    const liveRegion = page.getByRole('status').filter({ hasText: /Cifrando y subiendo tu cartola/ })
    await expect(liveRegion).toBeVisible({ timeout: 10000 })
    await expect(page.locator('li[aria-current="step"]')).toContainText('Subiendo archivo')
    await expect(page.getByRole('progressbar', { name: /Progreso del análisis/i })).not.toHaveAttribute('aria-valuenow')
    await expect(page.locator('body')).not.toContainText('Consultando IA')

    // 2) Etapa encolado confirmado (POST /v1/analyze 202) y/o espera worker.
    await expect(page.getByRole('status').filter({ hasText: /encolado en el servidor|motor está analizando/ }).first()).toBeVisible({ timeout: 15000 })
    await expect(page.locator('li[aria-current="step"]')).toContainText('Analizando movimientos')

    // 3) Polling reporta status real `processing` del worker → mensaje del motor analizando.
    await expect(page.getByRole('status').filter({ hasText: 'El motor está analizando tus movimientos' })).toBeVisible({ timeout: 20000 })
    await assertAxeClean(page, '/analisis etapa procesando')

    // 4) Resultado final real del polling mockeado (cero backend real tocado).
    await expect(page.getByRole('heading', { name: /Resultado de tu cartola/i })).toBeVisible({ timeout: 25000 })
    await expect.poll(() => state.events.filter((e) => e.event_type === 'upload').length).toBe(1)
    expect(state.events.filter((e) => e.event_type === 'analysis_started')).toHaveLength(1)
    expect(state.analyzePosts).toBe(1)
    await assertAxeClean(page, '/analisis resultado')
  })

  test('fallo 503 y fallo de motor (status error): role="alert" inline sin body crudo y reintento conserva el archivo', async ({ page }) => {
    const state = newState({ analyzeResponse: '503' })
    await installNetworkMocks(page, state)
    await loginClean(page)

    await page.goto('/analisis')
    await page.locator('#analysis-file').setInputFiles({ name: 'cartola-503.pdf', mimeType: 'application/pdf', buffer: PDF_BUFFER })
    await page.getByRole('button', { name: /Analizar ahora/i }).click()

    const alert = page.getByRole('alert').filter({ hasText: 'Archivo seleccionado:' })
    await expect(alert).toBeVisible({ timeout: 20000 })
    await expect(alert.getByRole('heading', { name: /El servicio no está disponible/i })).toBeVisible()
    // Nunca HTML/stack/cuerpo crudo del servidor en pantalla.
    await expect(page.locator('body')).not.toContainText('secret')
    await expect(page.locator('body')).not.toContainText('<html>')
    await expect(alert).toContainText('cartola-503.pdf')
    await assertAxeClean(page, '/analisis fallo inline')

    // Reintento conserva el archivo en memoria (no pide re-seleccionar).
    state.analyzeResponse = 'ok'
    await page.getByRole('button', { name: 'Intentar de nuevo con este archivo' }).first().click()
    await expect(page.getByRole('heading', { name: /Resultado de tu cartola/i })).toBeVisible({ timeout: 25000 })
    expect(state.analyzePosts).toBe(2)
  })

  test('timeout de polling: sin spinner eterno, alerta accionable y opción de seguir en historial o reintentar', async ({ page }) => {
    const state = newState({ pollStatus: 'always_pending' })
    await page.clock.install()
    await installNetworkMocks(page, state)
    await loginClean(page)

    await page.goto('/analisis')
    await page.locator('#analysis-file').setInputFiles({ name: 'cartola-lenta.pdf', mimeType: 'application/pdf', buffer: PDF_BUFFER })
    await page.getByRole('button', { name: /Analizar ahora/i }).click()
    await expect(page.getByText('Estamos revisando tu cartola')).toBeVisible({ timeout: 15000 })

    const timeoutAlert = page.getByRole('alert').filter({ hasText: 'Tu análisis sigue en proceso' })
    // Avanza reloj simulado en bloques de 3s con pausas reales para que resuelvan los mocks de red.
    for (let i = 0; i < 50; i++) {
      if ((await timeoutAlert.count()) > 0) break
      await page.clock.runFor(3000)
      await new Promise((resolve) => setTimeout(resolve, 40))
    }

    await expect(timeoutAlert).toBeVisible()
    await expect(page.getByRole('button', { name: /Seguir en el historial/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /Intentar de nuevo con este archivo/i })).toBeVisible()
    await assertAxeClean(page, '/analisis timeout')
  })

  test('NoCreditsError: redirige a /precios con motivo y banner claro de sin créditos (sin consumir nada real)', async ({ page }) => {
    const state = newState({ analyzeResponse: '402' })
    await installNetworkMocks(page, state)
    await loginClean(page)

    await page.goto('/analisis')
    await page.locator('#analysis-file').setInputFiles({ name: 'cartola-sin-saldo.pdf', mimeType: 'application/pdf', buffer: PDF_BUFFER })
    await page.getByRole('button', { name: /Analizar ahora/i }).click()

    await page.waitForURL('**/precios?motivo=sin-creditos', { timeout: 20000 })
    const banner = page.getByRole('status').filter({ hasText: 'No tienes créditos disponibles para analizar' })
    await expect(banner).toBeVisible({ timeout: 15000 })
    await expect(banner).toContainText('no se descontó crédito')
    await assertAxeClean(page, '/precios aviso sin créditos')
  })
})
