/**
 * Lighthouse CI: budgets de Core Web Vitals para el frontend.
 *
 * Se ejecuta contra el build de producción (`npm run start`). Los budgets
 * "warn" quedan como señal en el reporte; el único budget que falla el job es
 * CLS > 0.25 (umbral "poor" de web.dev), porque un salto de layout es siempre
 * un defecto percibido y no depende de la velocidad del runner.
 *
 * INP no se puede medir en laboratorio: se usa Total Blocking Time (TBT) como
 * proxy estándar de Lighthouse.
 */
module.exports = {
  ci: {
    collect: {
      url: ['http://localhost:3000/'],
      startServerCommand: 'npm run start',
      startServerReadyPattern: 'Ready in|started server on|Local:',
      startServerReadyTimeout: 60000,
      numberOfRuns: 1,
      settings: {
        chromeFlags: '--no-sandbox --headless=new --disable-gpu',
      },
    },
    assert: {
      assertions: {
        'categories:performance': ['warn', { minScore: 0.7 }],
        'categories:accessibility': ['warn', { minScore: 0.9 }],
        'largest-contentful-paint': ['warn', { maxNumericValue: 2500 }],
        'cumulative-layout-shift': ['error', { maxNumericValue: 0.25 }],
        'total-blocking-time': ['warn', { maxNumericValue: 200 }],
        'first-contentful-paint': ['warn', { maxNumericValue: 1800 }],
      },
    },
    upload: {
      target: 'temporary-public-storage',
    },
  },
}
