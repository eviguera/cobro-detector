import { randomUUID } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'

// Acepta UUIDs y tokens alfanuméricos razonables (con -, _, ., :) pero evita
// caracteres de control/inyección en logs o headers. Si no es válido se genera uno.
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/

export function isValidRequestId(value: unknown): value is string {
  return typeof value === 'string' && REQUEST_ID_PATTERN.test(value)
}

export function resolveRequestId(header: string | string[] | undefined): string {
  const candidate = Array.isArray(header) ? header[0] : header
  if (isValidRequestId(candidate)) return candidate
  return randomUUID()
}

/** Opción `genReqId` de Fastify: reutiliza x-request-id entrante o genera uno. */
export function genReqId(req: { headers: IncomingHttpHeaders }): string {
  return resolveRequestId(req.headers['x-request-id'])
}
