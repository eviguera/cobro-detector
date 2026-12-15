import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import * as Sentry from '@sentry/node'

/** Error de negocio con status HTTP explícito y mensaje seguro para el cliente. */
export class HttpError extends Error {
  readonly statusCode: number
  readonly expose = true

  constructor(statusCode: number, message: string) {
    super(message)
    this.name = 'HttpError'
    this.statusCode = statusCode
  }
}

const STATUS_TEXT: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
}

// Códigos de Fastify con status 4xx cuyo mensaje es seguro de exponer (se usa
// un texto fijo en vez del mensaje original del parser para no filtrar detalles).
const SAFE_FASTIFY_ERROR_CODES: Record<string, string> = {
  FST_ERR_CTP_INVALID_JSON_BODY: 'Invalid JSON body',
  FST_ERR_CTP_EMPTY_JSON_BODY: 'Empty JSON body',
  FST_ERR_CTP_INVALID_MEDIA_TYPE: 'Unsupported Media Type',
  FST_ERR_CTP_INVALID_CONTENT_LENGTH: 'Invalid Content-Length',
  FST_ERR_CTP_BODY_TOO_LARGE: 'Request body is too large',
}

interface ZodLikeError extends Error {
  issues?: Array<{ message?: string }>
}

function isZodError(error: unknown): error is ZodLikeError {
  if (!error || typeof error !== 'object') return false
  const candidate = error as { name?: unknown; issues?: unknown }
  return candidate.name === 'ZodError' && Array.isArray(candidate.issues)
}

function isFastifyValidation(error: FastifyError): boolean {
  return Boolean(error.validation) || error.code === 'FST_ERR_VALIDATION'
}

function validationMessage(error: FastifyError): string {
  const first = error.validation?.[0] as { message?: string } | undefined
  return first?.message ?? error.message
}

function captureInSentry(error: unknown, service: string, requestId: string): void {
  if (!process.env.SENTRY_DSN) return
  try {
    Sentry.withScope((scope) => {
      scope.setTag('service', service)
      scope.setTag('request_id', requestId)
      Sentry.captureException(error)
    })
  } catch {
    // Sentry nunca debe tumbar el manejo de errores.
  }
}

interface ErrorClassification {
  statusCode: number
  clientMessage?: string
}

function classifyError(error: unknown): ErrorClassification {
  if (isZodError(error)) {
    return { statusCode: 400, clientMessage: error.issues?.[0]?.message ?? 'Invalid request' }
  }

  if (error instanceof HttpError) {
    return { statusCode: error.statusCode, clientMessage: error.message }
  }

  const err = error as Partial<FastifyError> | null
  if (err && typeof err === 'object') {
    if (isFastifyValidation(err as FastifyError)) {
      return { statusCode: 400, clientMessage: validationMessage(err as FastifyError) }
    }

    const code = typeof err.code === 'string' ? err.code : undefined
    if (code && SAFE_FASTIFY_ERROR_CODES[code]) {
      const statusCode =
        typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode <= 599
          ? err.statusCode
          : 400
      return { statusCode, clientMessage: SAFE_FASTIFY_ERROR_CODES[code] }
    }

    if (typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 500) {
      // Otros errores 4xx sin clasificar: se preserva el status pero se usa un
      // mensaje genérico para no filtrar internals de terceros/DB.
      const statusCode = err.statusCode
      return { statusCode, clientMessage: STATUS_TEXT[statusCode] ?? 'Bad Request' }
    }
  }

  return { statusCode: 500 }
}

function sendError(
  request: FastifyRequest,
  reply: FastifyReply,
  statusCode: number,
  clientMessage: string,
): FastifyReply {
  return reply.status(statusCode).send({ error: clientMessage, requestId: request.id })
}

/**
 * Instala el manejo global de errores y 404, y propaga x-request-id en cada respuesta.
 * - Validación/Zod → 400 con { error, requestId }
 * - HttpError / 4xx conocidos → su status con mensaje seguro
 * - Resto → 500 { error: 'Internal Server Error', requestId } sin filtrar stack/mensajes
 */
export function registerErrorHandling(app: FastifyInstance, options: { service: string }): void {
  const { service } = options

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id)
  })

  app.setNotFoundHandler((request, reply) => {
    reply.status(404).send({ error: 'Not Found', requestId: request.id })
  })

  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    const { statusCode, clientMessage } = classifyError(error)
    const safeMessage =
      statusCode >= 500 ? 'Internal Server Error' : (clientMessage ?? STATUS_TEXT[statusCode] ?? 'Bad Request')

    if (statusCode >= 500) {
      captureInSentry(error, service, request.id)
      request.log.error(
        { err: error, requestId: request.id, service },
        'Unhandled error',
      )
    } else {
      request.log.warn(
        { err: error, requestId: request.id, service, statusCode },
        'Request rejected',
      )
    }

    return sendError(request, reply, statusCode, safeMessage)
  })
}
