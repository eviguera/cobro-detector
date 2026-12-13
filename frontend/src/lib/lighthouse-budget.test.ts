/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires */
const lighthouserc = require('../../lighthouserc.js')

/**
 * Guard de los budgets de Lighthouse CI: si alguien borra un budget de Core
 * Web Vitals o apunta el collect a un comando que no arranca el build, el
 * monitoreo de performance se rompe silenciosamente. Este test lo detecta.
 */
describe('lighthouserc budgets', () => {
  const assertions = lighthouserc.ci.assert.assertions

  it('define budgets de Core Web Vitals', () => {
    expect(assertions['largest-contentful-paint']).toBeDefined()
    expect(assertions['cumulative-layout-shift']).toBeDefined()
    expect(assertions['total-blocking-time']).toBeDefined()
  })

  it('CLS falla el job solo en el umbral "poor" (0.25)', () => {
    const cls = assertions['cumulative-layout-shift']
    expect(cls[0]).toBe('error')
    expect(cls[1].maxNumericValue).toBeLessThanOrEqual(0.25)
  })

  it('arranca el server de producción de Next', () => {
    expect(lighthouserc.ci.collect.startServerCommand).toContain('start')
    expect(lighthouserc.ci.collect.url).toContain('http://localhost:3000/')
  })
})
