# Línea base de precision / recall / FP por banco y tipo

- **Dataset:** CobroDetector · set etiquetado de línea base — 40 casos, 40 hallazgos esperados.
- **Formatos:** CSV=26, XLSX=8, PDF=6.
- **Bancos cubiertos (10):** Banco Santander, BCI, Banco de Chile, BancoEstado, Itaú, Scotiabank, Banco Security, Banco Falabella, Banco Ripley, CorpBanca.
- **100% sintético / 0 PII real:** todas las filas son inventadas para formato de cartola; sin nombres, RUT, cuentas, tarjetas, teléfonos ni correos reales.

## Metodología

- **Camino del motor:** Sin IA: Provider determinístico devuelve { anomalies: [], summary: "", degraded: true }; en producción, si GROQ_API_KEY está ausente GroqAiAdapter lanza al construir el cliente y PipelineService captura la excepción, y si está vacía devuelve degraded. En ambos casos no hay anomalías de IA y corren solo las reglas determinísticas. Este benchmark no ejecuta ninguna llamada de red.
- **Clave de emparejamiento predicho↔ground truth:** `type|Math.round(Math.abs(amount))`.
- **Tolerancia de monto:** 0 CLP (montos enteros); **tolerancia de fecha:** no aplica (0 días).
- **Matching:** Emparejamiento greedy uno-a-uno por caso: cada hallazgo esperado consume a lo sumo un hallazgo predicho con el mismo type y monto absoluto redondeado a CLP entero. Los no emparejados son FP (predichos) o FN (esperados).
- **Precision:** TP / (TP + FP); 1 si no hubo predicciones.
- **Recall:** TP / (TP + FN); 1 si no hubo hallazgos esperados.
- **F1:** 2 * precision * recall / (precision + recall); 0 si precision + recall = 0.
- **Tasa de FP:** FP / (TP + FP) = 1 - precision; 0 si no hubo predicciones.

## Totales globales

| Casos | Fallidos | Esperados | Predichos | TP | FP | FN | Precision | Recall | F1 | Tasa FP | Desajustes banco detectado |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 40 | 0 | 40 | 53 | 38 | 15 | 2 | 71.7% | 95.0% | 81.7% | 28.3% | 0 |

## Por banco

| Banco | Casos | Esperados | Predichos | TP | FP | FN | Precision | Recall | F1 | Tasa FP |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Banco Santander | 4 | 4 | 6 | 4 | 2 | 0 | 66.7% | 100.0% | 80.0% | 33.3% |
| BCI | 4 | 4 | 5 | 4 | 1 | 0 | 80.0% | 100.0% | 88.9% | 20.0% |
| Banco de Chile | 4 | 5 | 7 | 4 | 3 | 1 | 57.1% | 80.0% | 66.7% | 42.9% |
| BancoEstado | 4 | 3 | 4 | 3 | 1 | 0 | 75.0% | 100.0% | 85.7% | 25.0% |
| Itaú | 4 | 4 | 5 | 4 | 1 | 0 | 80.0% | 100.0% | 88.9% | 20.0% |
| Scotiabank | 4 | 4 | 4 | 3 | 1 | 1 | 75.0% | 75.0% | 75.0% | 25.0% |
| Banco Security | 4 | 4 | 7 | 4 | 3 | 0 | 57.1% | 100.0% | 72.7% | 42.9% |
| Banco Falabella | 4 | 4 | 5 | 4 | 1 | 0 | 80.0% | 100.0% | 88.9% | 20.0% |
| Banco Ripley | 4 | 4 | 5 | 4 | 1 | 0 | 80.0% | 100.0% | 88.9% | 20.0% |
| CorpBanca | 4 | 4 | 5 | 4 | 1 | 0 | 80.0% | 100.0% | 88.9% | 20.0% |

## Por tipo de hallazgo

| Tipo | Esperados | Predichos | TP | FP | FN | Precision | Recall | F1 | Tasa FP |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `duplicate_commission` | 11 | 13 | 10 | 3 | 1 | 76.9% | 90.9% | 83.3% | 23.1% |
| `installment_error` | 6 | 8 | 5 | 3 | 1 | 62.5% | 83.3% | 71.4% | 37.5% |
| `duplicate_charge` | 11 | 14 | 11 | 3 | 0 | 78.6% | 100.0% | 88.0% | 21.4% |
| `unknown_charge` | 9 | 15 | 9 | 6 | 0 | 60.0% | 100.0% | 75.0% | 40.0% |
| `incorrect_charge` | 3 | 3 | 3 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |

## Por formato de archivo

| Formato | Casos | Esperados | Predichos | TP | FP | FN | Precision | Recall | F1 | Tasa FP |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| csv | 26 | 22 | 36 | 21 | 15 | 1 | 58.3% | 95.5% | 72.4% | 41.7% |
| xlsx | 8 | 10 | 9 | 9 | 0 | 1 | 100.0% | 90.0% | 94.7% | 0.0% |
| pdf | 6 | 8 | 8 | 8 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |

## Top 5 causas de FP

| # | Causa | Ocurrencias | Ejemplo sintético | Explicación técnica |
|---:|---|---:|---|---|
| 1 | unknown_charge · descriptor genérico legítimo | 6 | `chile-04` (Banco de Chile) · `unknown_charge` $50.000 · Cargo sin descripción clara: "TRF 001234" | Regla 4 (`detectGenericCharges` en src/domain/anomaly-rules.ts): cualquier gasto ≥ $1.000 cuyo texto normalizado empiece con COM/CARGO/COBRO/SERV/FEE/ADM/TRF/TRANSF/TRANSACCION/OPERACION y tenga ≤3 tokens (o sin tokens alfabéticos de ≥4 letras) se emite como `unknown_charge`, aunque sea una clave legítima del banco (TRF 001234, SERVICIO DE AGUA, CARGO POR EMISION). |
| 2 | duplicate_charge · mismo merchantKey y monto dentro de 10 días | 3 | `bci-04` (BCI) · `duplicate_charge` $3.500 · Cobro duplicado: cafe sintetico | Regla 2 (`detectDuplicateCharges`): agrupa por `merchantKey(description)` (primeros 3 tokens no-stopword, sin dígitos) + monto redondeado y clusteriza cargos a ≤10 días. No distingue compras legítimas repetidas del mismo comercio/monto, ni sucursales u operaciones distintas cuyo `merchantKey` colisiona por truncamiento a 3 tokens. |
| 3 | installment_error · merchantKey vacío/colisión en venta en cuotas e interés | 3 | `santander-04` (Banco Santander) · `installment_error` $9.800 · Intereses en venta sin interés | Regla 3 (`detectInstallmentErrors`): si la descripción de la venta en cuotas no deja tokens (p. ej. "VENTA EN CUOTAS SIN INTERES"), `merchantKey` es "" y la condición `merchant === ""` lo hace coincidir con cualquier interés del mismo mes. Además el emparejamiento exige igualdad exacta de `merchantKey`, por lo que variantes de glosa pueden no emparejar (FN). |
| 4 | duplicate_commission · comisiones legítimas de operaciones distintas | 2 | `santander-04` (Banco Santander) · `duplicate_commission` $12.000 · Comisión de crédito cobrada 2 veces | Regla 1 (`detectDuplicateCommissions`): agrupa por mes + `merchantKey` + `Math.round(|monto|/100)` y marca como duplicadas todas las comisiones del grupo salvo la primera. Los números de operación (OP 1001/OP 1002) se eliminan en `merchantKey`, por lo que dos comisiones legítimas de operaciones distintas se ven idénticas. |
| 5 | duplicate_commission · bucket /100 y tolerancia 1% agrupan montos distintos | 1 | `estado-04` (BancoEstado) · `duplicate_commission` $5.049 · Comisión de crédito cobrada 2 veces | Regla 1 (`detectDuplicateCommissions`): la clave de grupo usa `Math.round(|monto|/100)` y luego valida con `amountsClose` (diferencia ≤ max(1, 1% del monto)). Dos comisiones de montos distintos dentro del mismo bucket de $100 y del 1% se tratan como el mismo cobro unitario y se suma como recuperable el monto de la segunda. |

## Casos

| Caso | Banco | Formato | Esperados | Predichos | TP | FP | FN | Banco detectado | Estado |
|---|---|---|---:|---:|---:|---:|---:|---|---|
| `santander-01` | Banco Santander | csv | 2 | 2 | 2 | 0 | 0 | Banco Santander | OK |
| `santander-02` | Banco Santander | xlsx | 2 | 2 | 2 | 0 | 0 | Banco Santander | OK |
| `santander-03` | Banco Santander | csv | 0 | 0 | 0 | 0 | 0 | Banco Santander | OK |
| `santander-04` | Banco Santander | csv | 0 | 2 | 0 | 2 | 0 | Banco Santander | DIFERENCIAS |
| `bci-01` | BCI | csv | 2 | 2 | 2 | 0 | 0 | BCI | OK |
| `bci-02` | BCI | pdf | 1 | 1 | 1 | 0 | 0 | BCI | OK |
| `bci-03` | BCI | xlsx | 1 | 1 | 1 | 0 | 0 | BCI | OK |
| `bci-04` | BCI | csv | 0 | 1 | 0 | 1 | 0 | BCI | DIFERENCIAS |
| `chile-01` | Banco de Chile | csv | 2 | 2 | 2 | 0 | 0 | Banco de Chile | OK |
| `chile-02` | Banco de Chile | pdf | 2 | 2 | 2 | 0 | 0 | Banco de Chile | OK |
| `chile-03` | Banco de Chile | xlsx | 1 | 0 | 0 | 0 | 1 | Banco de Chile | DIFERENCIAS |
| `chile-04` | Banco de Chile | csv | 0 | 3 | 0 | 3 | 0 | Banco de Chile | DIFERENCIAS |
| `estado-01` | BancoEstado | csv | 2 | 2 | 2 | 0 | 0 | BancoEstado | OK |
| `estado-02` | BancoEstado | pdf | 1 | 1 | 1 | 0 | 0 | BancoEstado | OK |
| `estado-03` | BancoEstado | csv | 0 | 0 | 0 | 0 | 0 | BancoEstado | OK |
| `estado-04` | BancoEstado | csv | 0 | 1 | 0 | 1 | 0 | BancoEstado | DIFERENCIAS |
| `itau-01` | Itaú | csv | 3 | 3 | 3 | 0 | 0 | Itaú | OK |
| `itau-02` | Itaú | xlsx | 1 | 1 | 1 | 0 | 0 | Itaú | OK |
| `itau-03` | Itaú | pdf | 0 | 0 | 0 | 0 | 0 | Itaú | OK |
| `itau-04` | Itaú | csv | 0 | 1 | 0 | 1 | 0 | Itaú | DIFERENCIAS |
| `scotiabank-01` | Scotiabank | csv | 2 | 2 | 2 | 0 | 0 | Scotiabank | OK |
| `scotiabank-02` | Scotiabank | xlsx | 1 | 1 | 1 | 0 | 0 | Scotiabank | OK |
| `scotiabank-03` | Scotiabank | csv | 1 | 0 | 0 | 0 | 1 | Scotiabank | DIFERENCIAS |
| `scotiabank-04` | Scotiabank | csv | 0 | 1 | 0 | 1 | 0 | Scotiabank | DIFERENCIAS |
| `security-01` | Banco Security | csv | 2 | 2 | 2 | 0 | 0 | Banco Security | OK |
| `security-02` | Banco Security | pdf | 2 | 2 | 2 | 0 | 0 | Banco Security | OK |
| `security-03` | Banco Security | xlsx | 0 | 0 | 0 | 0 | 0 | Banco Security | OK |
| `security-04` | Banco Security | csv | 0 | 3 | 0 | 3 | 0 | Banco Security | DIFERENCIAS |
| `falabella-01` | Banco Falabella | csv | 2 | 2 | 2 | 0 | 0 | Banco Falabella | OK |
| `falabella-02` | Banco Falabella | xlsx | 2 | 2 | 2 | 0 | 0 | Banco Falabella | OK |
| `falabella-03` | Banco Falabella | csv | 0 | 0 | 0 | 0 | 0 | Banco Falabella | OK |
| `falabella-04` | Banco Falabella | csv | 0 | 1 | 0 | 1 | 0 | Banco Falabella | DIFERENCIAS |
| `ripley-01` | Banco Ripley | csv | 2 | 2 | 2 | 0 | 0 | Banco Ripley | OK |
| `ripley-02` | Banco Ripley | pdf | 2 | 2 | 2 | 0 | 0 | Banco Ripley | OK |
| `ripley-03` | Banco Ripley | csv | 0 | 0 | 0 | 0 | 0 | Banco Ripley | OK |
| `ripley-04` | Banco Ripley | csv | 0 | 1 | 0 | 1 | 0 | Banco Ripley | DIFERENCIAS |
| `corpbanca-01` | CorpBanca | csv | 2 | 2 | 2 | 0 | 0 | CorpBanca | OK |
| `corpbanca-02` | CorpBanca | xlsx | 2 | 2 | 2 | 0 | 0 | CorpBanca | OK |
| `corpbanca-03` | CorpBanca | csv | 0 | 0 | 0 | 0 | 0 | CorpBanca | OK |
| `corpbanca-04` | CorpBanca | csv | 0 | 1 | 0 | 1 | 0 | CorpBanca | DIFERENCIAS |

