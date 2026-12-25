import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import crypto from 'node:crypto'
import { MercadoPagoGatewayAdapter } from './mercadopago-gateway.adapter.js'

const SECRET = 'test-webhook-secret-abc123'
const DATA_ID = 'pay-12345'
const REQUEST_ID = 'req-xyz-123'

const freshTs = () => String(Math.floor(Date.now() / 1000))

function hmacFor(manifest: string, secret = SECRET): string {
  return crypto.createHmac('sha256', secret).update(manifest).digest('hex')
}

function sign(dataId: string, requestId: string, ts: string, secret = SECRET): string {
  const manifest = `id:${dataId};request-id:${requestId};ts:${ts};`
  return `ts=${ts},v1=${hmacFor(manifest, secret)}`
}

function bodyWith(dataId: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ type: 'payment', data: { id: dataId }, ...extra })
}

describe('MercadoPagoGatewayAdapter.verifyWebhook — matriz de firma HMAC-SHA256', () => {
  let adapter: MercadoPagoGatewayAdapter

  beforeEach(() => {
    process.env.MERCADOPAGO_WEBHOOK_SECRET = SECRET
    adapter = new MercadoPagoGatewayAdapter()
  })

  afterEach(() => {
    delete process.env.MERCADOPAGO_WEBHOOK_SECRET
  })

  it('acepta la firma estándar con x-request-id en header y data.id del body', () => {
    const ts = freshTs()
    const signature = sign(DATA_ID, REQUEST_ID, ts)

    expect(adapter.verifyWebhook(signature, bodyWith(DATA_ID), REQUEST_ID)).toBe(true)
  })

  it('acepta request-id del body solo cuando el header no viene', () => {
    const ts = freshTs()
    const signature = sign(DATA_ID, REQUEST_ID, ts)
    const body = bodyWith(DATA_ID, { 'request-id': REQUEST_ID })

    expect(adapter.verifyWebhook(signature, body)).toBe(true)
  })

  it('acepta data.id alfanumérico firmado en minúsculas (estándar MercadoPago)', () => {
    const ts = freshTs()
    const signature = sign('payment-abc', REQUEST_ID, ts)

    expect(adapter.verifyWebhook(signature, bodyWith('PAYMENT-ABC'), REQUEST_ID)).toBe(true)
  })

  it('tolera espacios alrededor de las partes de x-signature', () => {
    const ts = freshTs()
    const signature = `ts=${ts}, v1=${hmacFor(`id:${DATA_ID};request-id:${REQUEST_ID};ts:${ts};`)}`

    expect(adapter.verifyWebhook(signature, bodyWith(DATA_ID), REQUEST_ID)).toBe(true)
  })

  it('rechaza un HMAC incorrecto', () => {
    const ts = freshTs()
    const signature = `ts=${ts},v1=${'0'.repeat(64)}`

    expect(adapter.verifyWebhook(signature, bodyWith(DATA_ID), REQUEST_ID)).toBe(false)
  })

  it('rechaza si x-request-id fue alterado respecto de lo firmado', () => {
    const ts = freshTs()
    const signature = sign(DATA_ID, REQUEST_ID, ts)

    expect(adapter.verifyWebhook(signature, bodyWith(DATA_ID), 'req-altered')).toBe(false)
  })

  it('rechaza si data.id del body fue alterado respecto de lo firmado', () => {
    const ts = freshTs()
    const signature = sign(DATA_ID, REQUEST_ID, ts)

    expect(adapter.verifyWebhook(signature, bodyWith('pay-99999'), REQUEST_ID)).toBe(false)
  })

  it('rechaza si data.id cambia pero el header request-id coincide', () => {
    const ts = freshTs()
    const signature = sign(DATA_ID, REQUEST_ID, ts)
    const body = bodyWith(DATA_ID, { 'request-id': REQUEST_ID })

    expect(adapter.verifyWebhook(signature, body, REQUEST_ID)).toBe(true)
    expect(adapter.verifyWebhook(signature, bodyWith('other-id', { 'request-id': REQUEST_ID }), REQUEST_ID)).toBe(false)
  })

  it.each([
    ['sin v1', (ts: string) => `ts=${ts}`],
    ['sin ts', () => `v1=${'a'.repeat(64)}`],
    ['v1 vacío', (ts: string) => `ts=${ts},v1=`],
    ['ts vacío', () => `ts=,v1=${'a'.repeat(64)}`],
    ['formato roto', () => 'not-a-signature'],
    ['solo comas', () => ',,,'],
    ['ts no numérico', () => `ts=abc,v1=${'a'.repeat(64)}`],
  ])('rechaza header malformado: %s', (_label, build) => {
    expect(adapter.verifyWebhook(build(freshTs()), bodyWith(DATA_ID), REQUEST_ID)).toBe(false)
  })

  it('rechaza un v1 de longitud distinta sin lanzar (longitud de buffers)', () => {
    const ts = freshTs()

    expect(() => adapter.verifyWebhook(`ts=${ts},v1=short`, bodyWith(DATA_ID), REQUEST_ID)).not.toThrow()
    expect(adapter.verifyWebhook(`ts=${ts},v1=short`, bodyWith(DATA_ID), REQUEST_ID)).toBe(false)
  })

  it('rechaza un ts viejo (más de 5 min, anti-replay)', () => {
    const staleTs = String(Math.floor(Date.now() / 1000) - 6 * 60)
    const signature = sign(DATA_ID, REQUEST_ID, staleTs)

    expect(adapter.verifyWebhook(signature, bodyWith(DATA_ID), REQUEST_ID)).toBe(false)
  })

  it('rechaza un ts futuro (más de 5 min)', () => {
    const futureTs = String(Math.floor(Date.now() / 1000) + 6 * 60)
    const signature = sign(DATA_ID, REQUEST_ID, futureTs)

    expect(adapter.verifyWebhook(signature, bodyWith(DATA_ID), REQUEST_ID)).toBe(false)
  })

  it('rechaza un body que no es JSON válido', () => {
    const ts = freshTs()
    const signature = sign(DATA_ID, REQUEST_ID, ts)

    expect(adapter.verifyWebhook(signature, '{not-json', REQUEST_ID)).toBe(false)
  })

  it('lanza (fail-closed) si MERCADOPAGO_WEBHOOK_SECRET no está configurado', () => {
    delete process.env.MERCADOPAGO_WEBHOOK_SECRET
    const ts = freshTs()
    const signature = sign(DATA_ID, REQUEST_ID, ts)

    expect(() => adapter.verifyWebhook(signature, bodyWith(DATA_ID), REQUEST_ID))
      .toThrow('Missing MERCADOPAGO_WEBHOOK_SECRET')
  })

  it('rechaza una firma hecha con otro secreto', () => {
    const ts = freshTs()
    const signature = sign(DATA_ID, REQUEST_ID, ts, 'otro-secreto')

    expect(adapter.verifyWebhook(signature, bodyWith(DATA_ID), REQUEST_ID)).toBe(false)
  })
})
