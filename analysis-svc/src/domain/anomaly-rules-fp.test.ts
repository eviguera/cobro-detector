import { describe, expect, it } from 'vitest'
import { detectRuleAnomalies } from './anomaly-rules'
import type { ParsedTransaction } from './analysis-result.entity'

function tx(overrides: Partial<ParsedTransaction> = {}): ParsedTransaction {
  return {
    id: 'tx-1',
    date: '2026-03-01',
    description: 'COMPRA LIDER',
    amount: -10_000,
    type: 'debit',
    ...overrides,
  }
}

/**
 * Regresiones de falsos positivos del baseline etiquetado (Item #18).
 * Cada bloque corresponde a una de las causas raíz documentadas en
 * benchmarks/labeled/results/baseline.md.
 */
describe('Regla 4 · unknown_charge no debe marcar claves de sistema legítimas', () => {
  it('ignora transferencia con folio, servicio básico y cargo por emisión', () => {
    const transactions = [
      tx({ id: 't1', date: '2026-03-03', description: 'TRF 001234', amount: -50_000 }),
      tx({ id: 't2', date: '2026-03-04', description: 'SERVICIO DE AGUA', amount: -15_400 }),
      tx({ id: 't3', date: '2026-03-05', description: 'CARGO POR EMISION', amount: -4_900 }),
    ]

    const anomalies = detectRuleAnomalies(transactions)

    expect(anomalies).toHaveLength(0)
  })

  it('mantiene unknown_charge para descriptores realmente opacos', () => {
    const transactions = [
      tx({ id: 'g1', date: '2026-03-01', description: 'COM 1234', amount: -3_000 }),
      tx({ id: 'g2', date: '2026-03-02', description: 'SERVICIO 4521', amount: -4_500 }),
      tx({ id: 'g3', date: '2026-03-03', description: 'CARGO SERVICIO DIGITAL', amount: -5_500 }),
      tx({ id: 'g4', date: '2026-03-04', description: 'OPERACION 778899', amount: -6_000 }),
    ]

    const anomalies = detectRuleAnomalies(transactions)

    expect(anomalies).toHaveLength(4)
    expect(anomalies.every((anomaly) => anomaly.type === 'unknown_charge')).toBe(true)
    expect(anomalies.map((anomaly) => anomaly.recoverableAmount)).toEqual([
      3_000,
      4_500,
      5_500,
      6_000,
    ])
  })
})

describe('Regla 2 · duplicate_charge con ventana conservadora y merchantKey completo', () => {
  it('no marca compras repetidas legítimas del mismo comercio y monto en días distintos', () => {
    const transactions = [
      tx({ id: 'c1', date: '2026-03-02', description: 'COMPRA CAFE SINTETICO', amount: -3_500 }),
      tx({ id: 'c2', date: '2026-03-04', description: 'COMPRA CAFE SINTETICO', amount: -3_500 }),
    ]

    expect(detectRuleAnomalies(transactions)).toHaveLength(0)
  })

  it('no colisiona por truncar merchantKey: transferencias a distintos beneficiarios el mismo día', () => {
    const transactions = [
      tx({
        id: 't1',
        date: '2026-03-05',
        description: 'TRANSFERENCIA BANCARIA ONLINE CLIENTE SINTETICO UNO',
        amount: -45_000,
      }),
      tx({
        id: 't2',
        date: '2026-03-05',
        description: 'TRANSFERENCIA BANCARIA ONLINE CLIENTE SINTETICO DOS',
        amount: -45_000,
      }),
    ]

    expect(detectRuleAnomalies(transactions)).toHaveLength(0)
  })

  it('sigue detectando el mismo cargo duplicado el mismo día', () => {
    const transactions = [
      tx({ id: 'd1', date: '2026-03-05', description: 'COMPRA FARMACIA AHUMADA', amount: -15_990 }),
      tx({ id: 'd2', date: '2026-03-05', description: 'COMPRA FARMACIA AHUMADA', amount: -15_990 }),
    ]

    const anomalies = detectRuleAnomalies(transactions)

    expect(anomalies).toHaveLength(1)
    expect(anomalies[0].type).toBe('duplicate_charge')
    expect(anomalies[0].recoverableAmount).toBe(15_990)
    expect(anomalies[0].transactionRefs).toEqual(['d2'])
  })
})

describe('Regla 3 · installment_error no usa merchantKey vacío como comodín', () => {
  it('no empareja una venta en cuotas sin comercio con cualquier interés del mismo mes', () => {
    const transactions = [
      tx({
        id: 's1',
        date: '2026-03-03',
        description: 'VENTA EN CUOTAS SIN INTERES',
        amount: -150_000,
      }),
      tx({
        id: 'i1',
        date: '2026-03-12',
        description: 'INTERES CORRIENTE ITAU',
        amount: -7_500,
      }),
    ]

    expect(detectRuleAnomalies(transactions)).toHaveLength(0)
  })

  it('empareja venta e interés cuando solo cambia el prefijo BANCO', () => {
    const transactions = [
      tx({
        id: 's1',
        date: '2026-03-05',
        description: 'VENTA TC BANCO DE CHILE 6 CUOTAS SIN INTERES',
        amount: -200_000,
      }),
      tx({
        id: 'i1',
        date: '2026-03-20',
        description: 'INTERES CORRIENTE CHILE',
        amount: -7_000,
      }),
    ]

    const anomalies = detectRuleAnomalies(transactions)

    expect(anomalies).toHaveLength(1)
    expect(anomalies[0].type).toBe('installment_error')
    expect(anomalies[0].recoverableAmount).toBe(7_000)
    expect(anomalies[0].transactionRefs).toEqual(['i1'])
  })
})

describe('Regla 1 · duplicate_commission distingue operaciones y montos', () => {
  it('no marca comisiones legítimas con códigos de operación distintos', () => {
    const transactions = [
      tx({
        id: 'c1',
        date: '2026-03-03',
        description: 'COMISION CREDITO SANTANDER OP 1001',
        amount: -12_000,
      }),
      tx({
        id: 'c2',
        date: '2026-03-18',
        description: 'COMISION CREDITO SANTANDER OP 1002',
        amount: -12_000,
      }),
    ]

    expect(detectRuleAnomalies(transactions)).toHaveLength(0)
  })

  it('no agrupa comisiones de montos distintos dentro del mismo bucket de $100', () => {
    const transactions = [
      tx({
        id: 'c1',
        date: '2026-03-03',
        description: 'COMISION CREDITO BANCO ESTADO OP 1001',
        amount: -5_000,
      }),
      tx({
        id: 'c2',
        date: '2026-03-17',
        description: 'COMISION CREDITO BANCO ESTADO OP 1002',
        amount: -5_049,
      }),
    ]

    expect(detectRuleAnomalies(transactions)).toHaveLength(0)
  })

  it('sigue detectando dos comisiones idénticas sin código de operación', () => {
    const transactions = [
      tx({ id: 'c1', date: '2026-03-03', description: 'COMISION CREDITO ITAU', amount: -8_000 }),
      tx({ id: 'c2', date: '2026-03-03', description: 'COMISION CREDITO ITAU', amount: -8_000 }),
    ]

    const anomalies = detectRuleAnomalies(transactions)

    expect(anomalies).toHaveLength(1)
    expect(anomalies[0].type).toBe('duplicate_commission')
    expect(anomalies[0].recoverableAmount).toBe(8_000)
    expect(anomalies[0].transactionRefs).toEqual(['c2'])
  })

  it('normaliza el prefijo BANCO al comparar glosas de comisión', () => {
    const transactions = [
      tx({ id: 'c1', date: '2026-03-02', description: 'COMISION CREDITO SCOTIABANK', amount: -9_500 }),
      tx({
        id: 'c2',
        date: '2026-03-02',
        description: 'COMISION CREDITO BANCO SCOTIABANK',
        amount: -9_500,
      }),
    ]

    const anomalies = detectRuleAnomalies(transactions)

    expect(anomalies).toHaveLength(1)
    expect(anomalies[0].type).toBe('duplicate_commission')
    expect(anomalies[0].recoverableAmount).toBe(9_500)
    expect(anomalies[0].transactionRefs).toEqual(['c2'])
  })
})
