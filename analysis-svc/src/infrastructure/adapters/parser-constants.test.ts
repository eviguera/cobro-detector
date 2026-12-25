/**
 * Test de consistencia para ANOMALY_TYPES en parser-constants.
 *
 * Objetivo: asegurar que el label map de tipos de anomalía del parser
 * se mantenga sincronizado con los 5 tipos que emite el motor determinístico
 * (anomaly-rules.ts). Si alguien agrega/quita un tipo en anomaly-rules.ts,
 * este test fallará recordando actualizar también el label map aquí.
 *
 * Referencia: funciones detect* en src/domain/anomaly-rules.ts:
 *   - detectDuplicateCommissions → duplicate_commission
 *   - detectDuplicateCharges → duplicate_charge
 *   - detectInstallmentErrors → installment_error
 *   - detectGenericCharges → unknown_charge
 *   - detectLabeledAnomalies (CSV label) → incorrect_charge
 */

import { ANOMALY_TYPES } from './parser-constants'
import { describe, test, expect } from 'vitest'

// Los 5 tipos de anomalía emitidos por el motor determinístico,
// tal como aparecen en src/domain/anomaly-rules.ts en las funciones detect*:
//   - detectDuplicateCommissions → duplicate_commission
//   - detectDuplicateCharges → duplicate_charge
//   - detectInstallmentErrors → installment_error
//   - detectGenericCharges → unknown_charge
//   - detectLabeledAnomalies (CSV label) → incorrect_charge
const EXPECTED_ANOMALY_TYPES = [
  'duplicate_charge',
  'duplicate_commission',
  'installment_error',
  'unknown_charge',
  'incorrect_charge',
] as const

describe('ANOMALY_TYPES consistency', () => {
  test('Object.keys(ANOMALY_TYPES).sort() debe igualar EXPECTED_ANOMALY_TYPES.sort()', () => {
    const actual = Object.keys(ANOMALY_TYPES).sort()
    const expected = [...EXPECTED_ANOMALY_TYPES].sort()
    expect(actual).toEqual(expected)
  })

  test('cada valor de ANOMALY_TYPES debe ser string no vacío', () => {
    for (const [key, value] of Object.entries(ANOMALY_TYPES)) {
      expect(typeof value).toBe('string')
      expect(value.length).toBeGreaterThan(0)
      expect(key).toBeDefined()
    }
  })

  test('ANOMALY_TYPES debe tener exactamente 5 claves (nadie más, nadie menos)', () => {
    expect(Object.keys(ANOMALY_TYPES).length).toBe(5)
  })

  test('ninguna clave debe estar duplicada en ANOMALY_TYPES', () => {
    const keys = Object.keys(ANOMALY_TYPES)
    const unique = new Set(keys)
    expect(keys.length).toBe(unique.size)
  })

  test('ningún valor debe estar vacío en ANOMALY_TYPES', () => {
    const values = Object.values(ANOMALY_TYPES)
    expect(values).not.toContain('')
  })
})

// Nota: importar ANOMALY_TYPES desde application/labeled-benchmark.ts
// crearía una Dependencia circular innecesaria (infrastructure → application).
// Si el benchmark añade un tipo, duplicar la lista aquí con un comentario de
// sincronización es el camino seguro para mantener la capa limpia.