import type { ZodError } from 'zod'

/**
 * Convierte un ZodError en un mapa campo → primer mensaje, listo para pintar
 * errores inline accesibles (`aria-describedby` + `role="alert"`).
 */
export function getFieldErrors(error: ZodError): Record<string, string> {
  const fieldErrors: Record<string, string> = {}
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? String(issue.path[0]) : 'form'
    if (!(key in fieldErrors)) fieldErrors[key] = issue.message
  }
  return fieldErrors
}

/** Primer mensaje de un ZodError, para toasts o alertas generales. */
export function firstErrorMessage(error: ZodError): string {
  return error.issues[0]?.message ?? 'Los datos enviados no son válidos.'
}
