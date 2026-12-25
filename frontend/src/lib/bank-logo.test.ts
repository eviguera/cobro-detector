import {
  BANK_LOGO_SLUGS,
  bankColorFromName,
  bankInitials,
  bankSlugFromName,
} from './bank-logo'

describe('bankSlugFromName', () => {
  it.each([
    ['Banco Santander', 'santander'],
    ['BCI', 'bci'],
    ['Banco de Chile', 'chile'],
    ['BancoEstado', 'estado'],
    ['Itaú', 'itau'],
    ['Scotiabank', 'scotiabank'],
    ['Banco Security', 'security'],
    ['Banco Falabella', 'falabella'],
    ['Banco Ripley', 'ripley'],
    ['CorpBanca', 'corpbanca'],
    ['scotia', 'scotiabank'],
    ['scotiabank', 'scotiabank'],
    ['santander', 'santander'],
    ['estado', 'estado'],
    ['banco estado', 'estado'],
    ['Santander', 'santander'],
    ['Security', 'security'],
    ['Falabella', 'falabella'],
    ['Ripley', 'ripley'],
  ])('mapea %j a slug %j', (input, expected) => {
    expect(bankSlugFromName(input)).toBe(expected)
  })

  it('normaliza mayúsculas, acentos y espacios extra', () => {
    expect(bankSlugFromName('  BANCO   SANTANDER ')).toBe('santander')
    expect(bankSlugFromName('ITAÚ')).toBe('itau')
    expect(bankSlugFromName('bancoestado')).toBe('estado')
    expect(bankSlugFromName('Banco De Chile')).toBe('chile')
  })

  it.each([null, undefined, '', '   ', 'Banco Desconocido', 'Banco Desconocido 123'])(
    'retorna null para entrada no reconocida %j',
    (input) => {
      expect(bankSlugFromName(input)).toBeNull()
    },
  )

  it('todos los slugs expuestos en BANK_LOGO_SLUGS son resolubles y únicos', () => {
    expect(new Set(BANK_LOGO_SLUGS).size).toBe(10)
    for (const slug of BANK_LOGO_SLUGS) {
      expect(bankSlugFromName(slug)).toBe(slug)
    }
  })
})

describe('bankInitials', () => {
  it.each([
    ['Banco Desconocido', 'BD'],
    ['Banco Santander', 'BS'],
    ['BCI', 'BC'],
    ['Santander', 'SA'],
    ['  CorpBanca  ', 'CO'],
  ])('obtiene iniciales de %j como %j', (input, expected) => {
    expect(bankInitials(input)).toBe(expected)
  })

  it.each([null, undefined, '', '   '])('retorna ? si el nombre está vacío (%j)', (input) => {
    expect(bankInitials(input)).toBe('?')
  })
})

describe('bankColorFromName', () => {
  it('retorna un color hex válido y estable para el mismo nombre', () => {
    const color = bankColorFromName('Banco Desconocido')
    expect(color).toMatch(/^#[0-9A-F]{6}$/i)
    expect(bankColorFromName('Banco Desconocido')).toBe(color)
  })

  it('es estable ante diferencias de acentos, mayúsculas y espacios', () => {
    expect(bankColorFromName('Itaú')).toBe(bankColorFromName('  itau '))
  })

  it('maneja null/undefined sin lanzar y retorna hex válido', () => {
    expect(bankColorFromName(null)).toMatch(/^#[0-9A-F]{6}$/i)
    expect(bankColorFromName(undefined)).toBe(bankColorFromName(''))
  })
})
