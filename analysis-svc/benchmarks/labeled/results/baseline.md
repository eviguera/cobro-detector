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
| 40 | 0 | 40 | 40 | 40 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% | 0 |

## Por banco

| Banco | Casos | Esperados | Predichos | TP | FP | FN | Precision | Recall | F1 | Tasa FP |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Banco Santander | 4 | 4 | 4 | 4 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |
| BCI | 4 | 4 | 4 | 4 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |
| Banco de Chile | 4 | 5 | 5 | 5 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |
| BancoEstado | 4 | 3 | 3 | 3 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |
| Itaú | 4 | 4 | 4 | 4 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |
| Scotiabank | 4 | 4 | 4 | 4 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |
| Banco Security | 4 | 4 | 4 | 4 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |
| Banco Falabella | 4 | 4 | 4 | 4 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |
| Banco Ripley | 4 | 4 | 4 | 4 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |
| CorpBanca | 4 | 4 | 4 | 4 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |

## Por tipo de hallazgo

| Tipo | Esperados | Predichos | TP | FP | FN | Precision | Recall | F1 | Tasa FP |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `duplicate_commission` | 11 | 11 | 11 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |
| `installment_error` | 6 | 6 | 6 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |
| `duplicate_charge` | 11 | 11 | 11 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |
| `unknown_charge` | 9 | 9 | 9 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |
| `incorrect_charge` | 3 | 3 | 3 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |

## Por formato de archivo

| Formato | Casos | Esperados | Predichos | TP | FP | FN | Precision | Recall | F1 | Tasa FP |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| csv | 26 | 22 | 22 | 22 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |
| xlsx | 8 | 10 | 10 | 10 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |
| pdf | 6 | 8 | 8 | 8 | 0 | 0 | 100.0% | 100.0% | 100.0% | 0.0% |

## Top 5 causas de FP

| # | Causa | Ocurrencias | Ejemplo sintético | Explicación técnica |
|---:|---|---:|---|---|
| — | Sin falsos positivos en esta corrida | 0 | — | — |

## Casos

| Caso | Banco | Formato | Esperados | Predichos | TP | FP | FN | Banco detectado | Estado |
|---|---|---|---:|---:|---:|---:|---:|---|---|
| `santander-01` | Banco Santander | csv | 2 | 2 | 2 | 0 | 0 | Banco Santander | OK |
| `santander-02` | Banco Santander | xlsx | 2 | 2 | 2 | 0 | 0 | Banco Santander | OK |
| `santander-03` | Banco Santander | csv | 0 | 0 | 0 | 0 | 0 | Banco Santander | OK |
| `santander-04` | Banco Santander | csv | 0 | 0 | 0 | 0 | 0 | Banco Santander | OK |
| `bci-01` | BCI | csv | 2 | 2 | 2 | 0 | 0 | BCI | OK |
| `bci-02` | BCI | pdf | 1 | 1 | 1 | 0 | 0 | BCI | OK |
| `bci-03` | BCI | xlsx | 1 | 1 | 1 | 0 | 0 | BCI | OK |
| `bci-04` | BCI | csv | 0 | 0 | 0 | 0 | 0 | BCI | OK |
| `chile-01` | Banco de Chile | csv | 2 | 2 | 2 | 0 | 0 | Banco de Chile | OK |
| `chile-02` | Banco de Chile | pdf | 2 | 2 | 2 | 0 | 0 | Banco de Chile | OK |
| `chile-03` | Banco de Chile | xlsx | 1 | 1 | 1 | 0 | 0 | Banco de Chile | OK |
| `chile-04` | Banco de Chile | csv | 0 | 0 | 0 | 0 | 0 | Banco de Chile | OK |
| `estado-01` | BancoEstado | csv | 2 | 2 | 2 | 0 | 0 | BancoEstado | OK |
| `estado-02` | BancoEstado | pdf | 1 | 1 | 1 | 0 | 0 | BancoEstado | OK |
| `estado-03` | BancoEstado | csv | 0 | 0 | 0 | 0 | 0 | BancoEstado | OK |
| `estado-04` | BancoEstado | csv | 0 | 0 | 0 | 0 | 0 | BancoEstado | OK |
| `itau-01` | Itaú | csv | 3 | 3 | 3 | 0 | 0 | Itaú | OK |
| `itau-02` | Itaú | xlsx | 1 | 1 | 1 | 0 | 0 | Itaú | OK |
| `itau-03` | Itaú | pdf | 0 | 0 | 0 | 0 | 0 | Itaú | OK |
| `itau-04` | Itaú | csv | 0 | 0 | 0 | 0 | 0 | Itaú | OK |
| `scotiabank-01` | Scotiabank | csv | 2 | 2 | 2 | 0 | 0 | Scotiabank | OK |
| `scotiabank-02` | Scotiabank | xlsx | 1 | 1 | 1 | 0 | 0 | Scotiabank | OK |
| `scotiabank-03` | Scotiabank | csv | 1 | 1 | 1 | 0 | 0 | Scotiabank | OK |
| `scotiabank-04` | Scotiabank | csv | 0 | 0 | 0 | 0 | 0 | Scotiabank | OK |
| `security-01` | Banco Security | csv | 2 | 2 | 2 | 0 | 0 | Banco Security | OK |
| `security-02` | Banco Security | pdf | 2 | 2 | 2 | 0 | 0 | Banco Security | OK |
| `security-03` | Banco Security | xlsx | 0 | 0 | 0 | 0 | 0 | Banco Security | OK |
| `security-04` | Banco Security | csv | 0 | 0 | 0 | 0 | 0 | Banco Security | OK |
| `falabella-01` | Banco Falabella | csv | 2 | 2 | 2 | 0 | 0 | Banco Falabella | OK |
| `falabella-02` | Banco Falabella | xlsx | 2 | 2 | 2 | 0 | 0 | Banco Falabella | OK |
| `falabella-03` | Banco Falabella | csv | 0 | 0 | 0 | 0 | 0 | Banco Falabella | OK |
| `falabella-04` | Banco Falabella | csv | 0 | 0 | 0 | 0 | 0 | Banco Falabella | OK |
| `ripley-01` | Banco Ripley | csv | 2 | 2 | 2 | 0 | 0 | Banco Ripley | OK |
| `ripley-02` | Banco Ripley | pdf | 2 | 2 | 2 | 0 | 0 | Banco Ripley | OK |
| `ripley-03` | Banco Ripley | csv | 0 | 0 | 0 | 0 | 0 | Banco Ripley | OK |
| `ripley-04` | Banco Ripley | csv | 0 | 0 | 0 | 0 | 0 | Banco Ripley | OK |
| `corpbanca-01` | CorpBanca | csv | 2 | 2 | 2 | 0 | 0 | CorpBanca | OK |
| `corpbanca-02` | CorpBanca | xlsx | 2 | 2 | 2 | 0 | 0 | CorpBanca | OK |
| `corpbanca-03` | CorpBanca | csv | 0 | 0 | 0 | 0 | 0 | CorpBanca | OK |
| `corpbanca-04` | CorpBanca | csv | 0 | 0 | 0 | 0 | 0 | CorpBanca | OK |

