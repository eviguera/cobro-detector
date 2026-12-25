import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CompositeParserAdapter } from '../src/infrastructure/adapters/composite-parser.adapter.js'
import { PipelineService } from '../src/domain/pipeline.service.js'
import {
  deterministicAiProvider,
  loadManifest,
  renderJson,
  renderMarkdown,
  runLabeledBenchmark,
} from '../src/application/labeled-benchmark.js'

/**
 * Línea base reproducible de precision / recall / FP por banco y tipo.
 *
 * Uso:
 *   npm run benchmark:baseline
 *   npm run benchmark:baseline -- --out /ruta/a/resultados
 *
 * Salida:
 *   - benchmarks/labeled/results/baseline.json  (determinista, sin timestamps)
 *   - benchmarks/labeled/results/baseline.md    (tabla Markdown)
 *   - tabla Markdown por stdout
 *
 * Camino sin IA: `deterministicAiProvider` devuelve { anomalies: [], summary: '',
 * degraded: true } sin llamar a la red. En producción, cuando Groq no está
 * configurado, PipelineService también termina con 0 anomalías de IA: si
 * GROQ_API_KEY está ausente GroqAiAdapter lanza al construir el cliente y el
 * pipeline captura la excepción; si está vacía devuelve `degraded: true`.
 */

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

function resolveOutDir(argv: string[]): string {
  const index = argv.indexOf('--out')
  if (index >= 0 && argv[index + 1]) {
    return argv[index + 1]
  }
  return join(root, 'benchmarks', 'labeled', 'results')
}

async function main() {
  const manifest = loadManifest(root)
  const pipeline = new PipelineService(deterministicAiProvider, new CompositeParserAdapter())
  const report = await runLabeledBenchmark({
    manifest,
    fixturesDir: join(root, 'benchmarks', 'labeled', 'cartolas'),
    pipeline,
  })

  const markdown = renderMarkdown(report)
  const json = renderJson(report)

  const outDir = resolveOutDir(process.argv.slice(2))
  mkdirSync(outDir, { recursive: true })
  writeFileSync(join(outDir, 'baseline.json'), json, 'utf8')
  writeFileSync(join(outDir, 'baseline.md'), markdown, 'utf8')

  process.stdout.write(markdown)

  if (report.totals.failedCases > 0) {
    console.error(
      `\nLínea base: ${report.totals.failedCases} caso(s) fallaron al ejecutar el pipeline.`,
    )
    process.exit(1)
  }
}

main().catch((error) => {
  console.error('Error ejecutando la línea base etiquetada:', error)
  process.exit(1)
})
