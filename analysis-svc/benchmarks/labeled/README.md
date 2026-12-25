# Línea base etiquetada por banco y tipo (Item #5)

Set de 40 casos sintéticos con ground truth explícito para medir **precision,
recall, F1 y tasa de FP** del motor determinístico de `analysis-svc`, desglosado
por banco, tipo de hallazgo y formato de archivo, más el **top 5 de causas de FP**.

## Cómo correrlo

```bash
cd analysis-svc
npm run benchmark:baseline
# opcional: escribir el reporte en otro directorio
npm run benchmark:baseline -- --out /ruta/a/resultados
```

Salida reproducible:

- `benchmarks/labeled/results/baseline.json` (determinista, sin timestamps ni
  rutas absolutas; dos corridas consecutivas dan el mismo SHA-256).
- `benchmarks/labeled/results/baseline.md` (tablas Markdown).
- La misma tabla Markdown por stdout.

Exit code: `0` si todos los casos se ejecutan; `1` solo si el pipeline falla en
algún caso o el manifiesto es inválido.

Regenerar los fixtures a partir del manifiesto (con `exceljs` real para XLSX y
un PDF 1.4 con capa de texto para PDF):

```bash
npm run benchmark:baseline:fixtures
```

## Inventario previo (antes de este set)

Todo dentro de `analysis-svc`:

- `benchmarks/cases.json` + `benchmarks/cartolas/*.csv` (6 casos, solo CSV):
  `santander-cuotas.csv`, `bci-duplicados.csv`, `chile-limpio.csv`,
  `estado-mixto.csv`, `falabella-cuotas.csv`, `ripley-suscripciones.csv`.
- `scripts/benchmark.ts` (`npm run benchmark`, `npm run benchmark -- --strict`):
  corre `PipelineService` + `CompositeParserAdapter` sobre los 6 CSV con un
  `AiProvider` stub sin IA; empareja por `(tipo, monto absoluto redondeado)`.
  `--strict` falla si `precision < 0.9 || recall < 0.9 || failedCases > 0`.
  Solo imprime por consola; no tiene salida JSON ni desglose por banco/tipo.
- Otros tests con datos inline (sin archivos fixture en disco):
  `src/infrastructure/adapters/parser.test.ts`,
  `src/domain/anomaly-rules.test.ts`, `src/domain/pipeline.service.test.ts`.
- `src/infrastructure/adapters/parser.ts` soporta CSV y XLSX vía
  `parseExcelFile` (detecta ZIP `PK` / CSV) y PDF vía `parsePDFFile`
  (`pdf-parse@1.1.4` → pdf.js 1.10.100, extracción de texto local, sin OCR).
  `.xls` (OLE2) se rechaza explícitamente.
- Tipos que el motor emite realmente (código en
  `src/domain/anomaly-rules.ts`): `duplicate_commission`, `duplicate_charge`,
  `installment_error`, `unknown_charge`, `incorrect_charge`. Nota: el mapa
  `ANOMALY_TYPES` de `src/infrastructure/adapters/parser-constants.ts` no
  incluye `duplicate_charge` (drift de constante, no bloquea el motor).

El benchmark `--strict` anterior quedó **intacto**: este set vive en
`benchmarks/labeled/` con su propio runner `scripts/benchmark-labeled.ts` y su
propio script npm `benchmark:baseline`.

## Set etiquetado inicial

- **40 casos** = 10 bancos × 4 casos, 191 transacciones sintéticas.
- **Bancos (10, nombres canónicos de `parser-constants.BANKS`):** Banco
  Santander, BCI, Banco de Chile, BancoEstado, Itaú, Scotiabank, Banco
  Security, Banco Falabella, Banco Ripley, CorpBanca.
- **Formatos:** CSV 26, XLSX 8 (ZIP real generado con `exceljs`), PDF 6 (PDF 1.4
  con texto Helvetica, sin OCR ni red).
- **Tipos esperados (40 hallazgos):** `duplicate_commission` 11,
  `duplicate_charge` 11, `unknown_charge` 9, `installment_error` 6,
  `incorrect_charge` 3.
- **Ground truth:** `benchmarks/labeled/manifest.json`. Cada caso declara
  `id`, `bank`, `format`, `file`, `summary`, las `rows` sintéticas exactas y
  `expected` (lista de `{ type, amount }` con `note` opcional).
- **Fixtures:** `benchmarks/labeled/cartolas/<id>.<csv|xlsx|pdf>` generados desde
  las `rows` del manifiesto.
- **100% sintético / 0 PII real:** descripciones en mayúsculas con comercios
  genéricos (`COMPRA FARMACIA AHUMADA`, `COMPRA CAFE SINTETICO`, `PAGO CUENTA
  LUZ`, `CLIENTE SINTETICO UNO/DOS`), montos inventados y fechas 2026. No hay
  nombres de personas reales, RUT, cuentas, tarjetas, teléfonos, correos ni
  documentos reales. El test
  `src/application/labeled-benchmark.test.ts` valida formato real de cada
  archivo, match fila a fila contra el manifiesto, banco detectado y ausencia de
  patrones evidentes de PII (email, RUT, teléfono, tarjeta, `@`, URLs).

## Cómo corre el motor (camino exacto)

`scripts/benchmark-labeled.ts` instancia el pipeline real:

- `CompositeParserAdapter` → `parseExcelFile` (CSV/XLSX) o `parsePDFFile` (PDF).
- `PipelineService` con `deterministicAiProvider`: devuelve
  `{ anomalies: [], summary: '', degraded: true }` sin tocar la red.

En producción, cuando Groq no está configurado:
`GroqAiAdapter.analyze` → `analyzeTransactionsWithAI` (`src/infrastructure/adapters/groq-ai.adapter.ts`)
no produce anomalías de IA: si `GROQ_API_KEY` está ausente, `new Groq(...)` lanza
y `PipelineService.run` captura la excepción; si está vacía, retorna
`degraded: true` con `anomalies: []` y `summary: ''`. En ambos casos el
resultado es solo el motor determinístico de reglas
(`detectRuleAnomalies` + `mergeAnomalies` + `buildDeterministicSummary`).
El benchmark usa el provider determinístico para garantizar 0 llamadas de red
incluso si `GROQ_API_KEY` existe en el entorno.

### Nota importante sobre PDF

`pdf-parse@1.1.4` (pdf.js 1.10.100) falla con `bad XRef entry` cuando recibe un
`Buffer` de Node (incluso con `byteOffset === 0`) porque el backing
`ArrayBuffer` puede ser el pool de 8 KiB más grande que el archivo. El helper
`normalizeFixtureBuffer()` copia el PDF a un `Uint8Array` propio de tamaño
exacto antes de pasarlo al pipeline; esto no modifica `parser.ts` (archivo
bloqueado por el PR #30) y hace determinista la corrida. Es una limitación real
del parser en runtime que queda documentada para el siguiente ciclo.

## Definiciones de matching y métricas

- **Clave de emparejamiento:** `type|Math.round(Math.abs(amount))`.
- **Tolerancia de monto:** 0 CLP (los hallazgos ya reportan montos CLP enteros).
- **Tolerancia de fecha:** no aplica; los hallazgos agregan transacciones y los
  IDs generados por el parser (`tx-${Date.now().toString(36)}-NNNN`) no son estables.
- **Emparejamiento:** greedy uno-a-uno por caso. Cada hallazgo de `expected`
  consume a lo sumo un hallazgo predicho con la misma clave; los sobrantes
  predichos son FP y los esperados sin pareja son FN. Varios hallazgos por
  transacción: el motor ya deduplica/fusiona por `transactionRefs` en
  `mergeAnomalies`, y si emitiera dos hallazgos con la misma clave el segundo
  cuenta como FP (uno-a-uno).
- **Precision** = `TP / (TP + FP)` (1 si no hubo predicciones).
- **Recall** = `TP / (TP + FN)` (1 si no hubo hallazgos esperados).
- **F1** = `2 · precision · recall / (precision + recall)` (0 si ambas son 0).
- **Tasa de FP (`fpRate`)** = `FP / (TP + FP) = 1 - precision` (proporción de
  hallazgos emitidos que son falsos positivos; 0 si no hubo predicciones).

## Línea base obtenida

Corrida real de `npm run benchmark:baseline` (40 casos, 0 fallidos, 0
desajustes de banco detectado):

| Casos | Esperados | Predichos | TP | FP | FN | Precision | Recall | F1 | Tasa FP |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 40 | 40 | 53 | 38 | 15 | 2 | 71.7% | 95.0% | 81.7% | 28.3% |

Las tablas completas por banco, por tipo y por formato están en
`benchmarks/labeled/results/baseline.md` (y `baseline.json`).

### Top 5 causas de FP

1. **`unknown_charge` · descriptor genérico legítimo (6 ocurrencias).**
   `detectGenericCharges` (regla 4) marca gastos ≥ $1.000 con prefijo
   `COM/CARGO/COBRO/SERV/FEE/ADM/TRF/TRANSF/TRANSACCION/OPERACION` y ≤3 tokens.
   Ejemplos sintéticos: `TRF 001234`, `SERVICIO DE AGUA`, `SERVICIO DE LUZ`,
   `CARGO POR EMISION`.
2. **`duplicate_charge` · mismo `merchantKey` y monto dentro de 10 días (3).**
   `detectDuplicateCharges` (regla 2) agrupa por primeros 3 tokens no-stopword
   + monto y clusteriza a ≤10 días. Marca compras legítimas repetidas
   (`COMPRA CAFE SINTETICO` dos veces) y colisiones de `merchantKey` por
   truncamiento (`TRANSFERENCIA BANCARIA ONLINE CLIENTE SINTETICO UNO/DOS`).
3. **`installment_error` · `merchantKey` vacío/colisión (3).**
   `detectInstallmentErrors` (regla 3): una venta `VENTA EN CUOTAS SIN INTERES`
   produce `merchantKey === ""` y la condición `merchant === ""` la empareja con
   cualquier interés del mismo mes.
4. **`duplicate_commission` · comisiones legítimas de operaciones distintas (2).**
   `detectDuplicateCommissions` (regla 1) agrupa por mes + `merchantKey` +
   `Math.round(|monto|/100)`; los códigos de operación (`OP 1001`/`OP 1002`) se
   eliminan en `merchantKey`, por lo que dos comisiones legítimas se ven idénticas.
5. **`duplicate_commission` · bucket `/100` y tolerancia 1% (1).**
   Dos comisiones de montos distintos ($5.000 y $5.049) caen en el mismo bucket
   `Math.round(|monto|/100)=50` y pasan `amountsClose` (diferencia 49 ≤ 1% de
   5.000); se emite `duplicate_commission` con el monto de la segunda.

### Falsos negativos observados (2)

- `chile-03` (XLSX): venta `...BANCO DE CHILE 6 CUOTAS SIN INTERES`
  (`merchantKey="banco chile"`) e interés `INTERES CORRIENTE CHILE`
  (`merchantKey="chile"`): la regla 3 no empareja por `merchantKey` distinto.
- `scotiabank-03` (CSV): dos comisiones iguales de la misma operación con
  glosas `COMISION CREDITO SCOTIABANK` y `COMISION CREDITO BANCO SCOTIABANK`
  (`merchantKey="scotiabank"` vs `"banco scotiabank"`): la regla 1 no las agrupa.

## Estructura

```
benchmarks/labeled/
  manifest.json          # ground truth + filas sintéticas (fuente de verdad)
  cartolas/              # 40 fixtures reales (.csv/.xlsx/.pdf)
  results/baseline.json # salida determinista del runner
  results/baseline.md   # tablas Markdown
scripts/
  generate-labeled-fixtures.ts # regenera fixtures desde manifest.json
  benchmark-labeled.ts         # runner `npm run benchmark:baseline`
src/application/
  labeled-benchmark.ts         # matching, métricas, validación, reporte
  labeled-benchmark.test.ts    # integridad, PII, métricas a mano y smoke run
```
