/**
 * Normaliza el parámetro `next` del callback de autenticación para evitar
 * open redirects. Solo se aceptan rutas internas (que empiezan con `/` pero no
 * con `//`); cualquier otro valor (URL absoluta, protocol-relative, vacío)
 * cae al dashboard.
 */
export function safeNextPath(next: string | null): string {
  if (!next) return '/dashboard'
  if (typeof next !== 'string') return '/dashboard'
  if (!next.startsWith('/') || next.startsWith('//')) return '/dashboard'
  // Rechaza backslashes (algunos navegadores los normalizan a `/`).
  if (next.includes('\\')) return '/dashboard'
  // Evita saltos de línea / control chars en la URL de destino.
  if (/[\u0000-\u001f\u007f]/.test(next)) return '/dashboard'
  return next
}