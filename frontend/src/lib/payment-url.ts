/**
 * Valida que una URL de pago provenga de un host confiable de MercadoPago
 * antes de redirigir al usuario. Evita open redirects si un backend comprometido
 * o una respuesta inesperada devolviera una URL arbitraria.
 */
const TRUSTED_PAYMENT_HOSTS = [
  'mercadopago.com',
  'mercadopago.cl',
  'mercadopago.com.ar',
  'mercadopago.com.br',
  'mercadopago.com.mx',
  'mercadopago.com.co',
  'mercadopago.com.pe',
  'mercadopago.com.uy',
]

export function isTrustedPaymentUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.trim() === '') return false
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== 'https:') return false
  const host = url.hostname.toLowerCase()
  return TRUSTED_PAYMENT_HOSTS.some(
    (trusted) => host === trusted || host.endsWith(`.${trusted}`),
  )
}