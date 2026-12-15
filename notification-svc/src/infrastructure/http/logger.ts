import type { FastifyInstance } from 'fastify'

// Claves sensibles que pueden aparecer en logs de negocio (top-level o
// anidadas) además de headers de autenticación.
const SENSITIVE_KEYS = [
  'apiKey',
  'api_key',
  'key_text',
  'keyText',
  'key',
  'secret',
  'password',
  'token',
  'email',
  'userEmail',
  'user_email',
] as const

export const LOGGER_REDACT_PATHS: string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  ...SENSITIVE_KEYS,
  ...SENSITIVE_KEYS.map((key) => `*.${key}`),
]

const VALID_LEVELS = new Set(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])

export function getLogLevel(): string {
  const raw = (process.env.LOG_LEVEL ?? 'info').trim().toLowerCase()
  return VALID_LEVELS.has(raw) ? raw : 'info'
}

/** Opciones de pino para Fastify: nivel por env, base con servicio/entorno y redacción. */
export function buildLoggerOptions(service: string) {
  return {
    level: getLogLevel(),
    base: {
      service,
      env: process.env.NODE_ENV ?? 'development',
    },
    redact: {
      paths: [...LOGGER_REDACT_PATHS],
      censor: '[REDACTED]',
    },
  }
}

/** Log estructurado de una línea por request (junto al hook de métricas). */
export function registerResponseLogging(app: FastifyInstance): void {
  app.addHook('onResponse', async (request, reply) => {
    const durationMs = Math.round(reply.elapsedTime * 100) / 100
    request.log.info(
      {
        requestId: request.id,
        method: request.method,
        url: request.url,
        statusCode: reply.statusCode,
        durationMs,
      },
      'request completed',
    )
  })
}
