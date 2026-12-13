import { isTrustedPaymentUrl } from './payment-url'

describe('isTrustedPaymentUrl', () => {
  it('acepta hosts de MercadoPago', () => {
    expect(isTrustedPaymentUrl('https://www.mercadopago.cl/checkout/v1/redirect?pref_id=1')).toBe(true)
    expect(isTrustedPaymentUrl('https://sandbox.mercadopago.com/checkout')).toBe(true)
  })

  it('rechaza URLs no https, hosts desconocidos y valores inválidos', () => {
    expect(isTrustedPaymentUrl('http://www.mercadopago.cl/x')).toBe(false)
    expect(isTrustedPaymentUrl('https://evil.com/pay')).toBe(false)
    expect(isTrustedPaymentUrl('')).toBe(false)
    expect(isTrustedPaymentUrl(null)).toBe(false)
    expect(isTrustedPaymentUrl(42)).toBe(false)
    expect(isTrustedPaymentUrl('not-a-url')).toBe(false)
  })
})