import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'
import { genReqId, isValidRequestId, resolveRequestId } from './request-id.js'
import { HttpError, registerErrorHandling } from './error-handler.js'

function buildApp() {
  const app = Fastify({ logger: false, genReqId })
  registerErrorHandling(app, { service: 'test-svc' })
  app.get('/boom', async () => {
    throw new Error('password=super-secret db failure')
  })
  app.get('/zod', async () => {
    const error = new Error('Invalid input: expected string') as Error & { name: string; issues: Array<{ message: string }> }
    error.name = 'ZodError'
    error.issues = [{ message: 'Invalid input: expected string' }]
    throw error
  })
  app.get('/business', async () => {
    throw new HttpError(409, 'Recurso en conflicto')
  })
  app.get('/ok', async () => ({ ok: true }))
  return app
}

describe('request-id', () => {
  it('acepta uuid y tokens alfanuméricos sanos', () => {
    expect(resolveRequestId('550e8400-e29b-41d4-a716-446655440000')).toBe('550e8400-e29b-41d4-a716-446655440000')
    expect(resolveRequestId('req_ABC-123.4:5')).toBe('req_ABC-123.4:5')
    expect(isValidRequestId('abc')).toBe(true)
  })

  it('rechaza valores con caracteres raros o demasiado largos y genera uno nuevo', () => {
    expect(isValidRequestId('bad\r\nvalue')).toBe(false)
    expect(isValidRequestId('x'.repeat(129))).toBe(false)
    expect(isValidRequestId(undefined)).toBe(false)
    expect(resolveRequestId('bad value!')).toMatch(/^[0-9a-f-]{36}$/)
    expect(resolveRequestId(undefined)).toMatch(/^[0-9a-f-]{36}$/)
  })
})

describe('error handler global y not found', () => {
  it('refleja x-request-id entrante en la respuesta', async () => {
    const app = buildApp()
    const res = await app.inject({
      method: 'GET',
      url: '/ok',
      headers: { 'x-request-id': 'trace-abc-123' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.headers['x-request-id']).toBe('trace-abc-123')
    await app.close()
  })

  it('genera x-request-id cuando el entrante es inválido o falta', async () => {
    const app = buildApp()
    const res = await app.inject({
      method: 'GET',
      url: '/ok',
      headers: { 'x-request-id': 'bad value!' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/)
    await app.close()
  })

  it('devuelve 500 genérico con requestId sin filtrar el mensaje interno', async () => {
    const app = buildApp()
    const res = await app.inject({
      method: 'GET',
      url: '/boom',
      headers: { 'x-request-id': 'req-boom' },
    })
    expect(res.statusCode).toBe(500)
    const body = res.json()
    expect(body).toEqual({ error: 'Internal Server Error', requestId: 'req-boom' })
    expect(res.body).not.toContain('super-secret')
    expect(res.headers['x-request-id']).toBe('req-boom')
    await app.close()
  })

  it('traduce errores Zod a 400', async () => {
    const app = buildApp()
    const res = await app.inject({ method: 'GET', url: '/zod' })
    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(typeof body.error).toBe('string')
    expect(body.requestId).toBe(res.headers['x-request-id'])
    await app.close()
  })

  it('preserva status y mensaje de errores de negocio conocidos (HttpError)', async () => {
    const app = buildApp()
    const res = await app.inject({ method: 'GET', url: '/business' })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toEqual({ error: 'Recurso en conflicto', requestId: res.headers['x-request-id'] })
    await app.close()
  })

  it('devuelve 404 JSON con requestId para rutas inexistentes', async () => {
    const app = buildApp()
    const res = await app.inject({
      method: 'GET',
      url: '/no-existe',
      headers: { 'x-request-id': 'req-404' },
    })
    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({ error: 'Not Found', requestId: 'req-404' })
    expect(res.headers['x-request-id']).toBe('req-404')
    await app.close()
  })
})
