import Fastify from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LOGGER_REDACT_PATHS,
  buildLoggerOptions,
  getLogLevel,
  registerResponseLogging,
} from './logger.js'
import { genReqId } from './request-id.js'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('logger helper', () => {
  it('usa LOG_LEVEL (default info) y base con service/env', () => {
    vi.stubEnv('LOG_LEVEL', 'debug')
    vi.stubEnv('NODE_ENV', 'production')
    const opts = buildLoggerOptions('api-svc')
    expect(opts.level).toBe('debug')
    expect(opts.base).toEqual({ service: 'api-svc', env: 'production' })
    expect(opts.redact.censor).toBe('[REDACTED]')

    vi.stubEnv('LOG_LEVEL', 'nivel-invalido')
    expect(getLogLevel()).toBe('info')
    vi.stubEnv('LOG_LEVEL', '')
    expect(getLogLevel()).toBe('info')
  })

  it('incluye los paths sensibles elegidos en la configuración de redacción', () => {
    for (const required of [
      'req.headers.authorization',
      'req.headers.cookie',
      '*.apiKey',
      '*.key_text',
      '*.key',
      '*.secret',
      '*.password',
      '*.token',
      '*.email',
    ]) {
      expect(LOGGER_REDACT_PATHS).toContain(required)
    }
  })

  it('redacta headers, tokens y PII en los logs reales de pino', async () => {
    const lines: string[] = []
    const app = Fastify({
      logger: {
        ...buildLoggerOptions('api-svc'),
        stream: { write: (line: string) => lines.push(line) },
      },
    })

    app.log.info(
      {
        req: { headers: { authorization: 'Bearer SUPER_SECRET_TOKEN', cookie: 'session=COOKIE_SECRET' } },
        body: {
          apiKey: 'API_KEY_SECRET',
          key_text: 'KEY_TEXT_SECRET',
          key: 'RAW_KEY_SECRET',
          secret: 'SECRET_VALUE',
          password: 'PASSWORD_SECRET',
          token: 'TOKEN_SECRET',
          email: 'victim@example.com',
        },
        email: 'top@example.com',
        safe: 'visible',
      },
      'redaction sample',
    )

    await app.ready()
    const output = lines.join('')
    for (const secret of [
      'SUPER_SECRET_TOKEN',
      'COOKIE_SECRET',
      'API_KEY_SECRET',
      'KEY_TEXT_SECRET',
      'RAW_KEY_SECRET',
      'SECRET_VALUE',
      'PASSWORD_SECRET',
      'TOKEN_SECRET',
      'victim@example.com',
      'top@example.com',
    ]) {
      expect(output).not.toContain(secret)
    }
    expect(output).toContain('"safe":"visible"')
    expect(output).toContain('[REDACTED]')
    await app.close()
  })

  it('hook onResponse loguea requestId, method, url, statusCode y durationMs en una línea', async () => {
    const lines: string[] = []
    const app = Fastify({
      logger: {
        ...buildLoggerOptions('api-svc'),
        stream: { write: (line: string) => lines.push(line) },
      },
      genReqId,
    })
    registerResponseLogging(app)
    app.get('/ping', async () => ({ ok: true }))

    const res = await app.inject({
      method: 'GET',
      url: '/ping',
      headers: { 'x-request-id': 'req-log-1', authorization: 'Bearer SECRET' },
    })
    expect(res.statusCode).toBe(200)

    const parsedLines = lines
      .join('')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>)
    const responseLine = parsedLines.find((line) => line.msg === 'request completed')
    expect(responseLine).toBeDefined()
    expect(responseLine).toMatchObject({
      service: 'api-svc',
      requestId: 'req-log-1',
      method: 'GET',
      url: '/ping',
      statusCode: 200,
    })
    expect(typeof responseLine!.durationMs).toBe('number')
    expect(lines.join('')).not.toContain('Bearer SECRET')
    await app.close()
  })
})
