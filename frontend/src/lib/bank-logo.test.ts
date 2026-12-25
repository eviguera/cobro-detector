import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { BANK_SLUGS, bankFallbackColor, bankInitials, bankSlugFromName } from './bank-logo'

describe('bankSlugFromName', () => {
  it.each([
    ['santander', 'santander'],
    ['Banco Santander', 'santander'],
    ['bci', 'bci'],
    ['BCI', 'bci'],
    ['chile', 'chile'],
    ['Banco de Chile', 'chile'],
    ['estado', 'estado'],
    ['BancoEstado', 'estado'],
    ['Banco Estado', 'estado'],
    ['itau', 'itau'],
    ['Itaú', 'itau'],
    ['ITAÚ', 'itau'],
    ['scotiabank', 'scotiabank'],
    ['Scotiabank', 'scotiabank'],
    ['scotia', 'scotiabank'],
    ['security', 'security'],
    ['Banco Security', 'security'],
    ['falabella', 'falabella'],
    ['Banco Falabella', 'falabella'],
    ['ripley', 'ripley'],
    ['Banco Ripley', 'ripley'],
    ['corpbanca', 'corpbanca'],
    ['CorpBanca', 'corpbanca'],
  ])('resuelve %p → %p', (input, expected) => {
    expect(bankSlugFromName(input)).toBe(expected)
  })

  it('prioriza la marca específica en nombres compuestos', () => {
    expect(bankSlugFromName('Banco Santander Chile')).toBe('santander')
    expect(bankSlugFromName('Scotiabank Chile')).toBe('scotiabank')
  })

  it('retorna null para bancos desconocidos o valores vacíos', () => {
    expect(bankSlugFromName('Banco BICE')).toBeNull()
    expect(bankSlugFromName('desconocido')).toBeNull()
    expect(bankSlugFromName('')).toBeNull()
    expect(bankSlugFromName('   ')).toBeNull()
    expect(bankSlugFromName(null)).toBeNull()
    expect(bankSlugFromName(undefined)).toBeNull()
  })
})

describe('bankInitials', () => {
  it('usa las iniciales de las dos primeras palabras', () => {
    expect(bankInitials('Banco Santander')).toBe('BS')
    expect(bankInitials('Banco de Chile')).toBe('BD')
    expect(bankInitials('Banco Security')).toBe('BS')
  })

  it('usa dos letras cuando hay una sola palabra', () => {
    expect(bankInitials('BCI')).toBe('BC')
    expect(bankInitials('Itaú')).toBe('IT')
    expect(bankInitials('Scotiabank')).toBe('SC')
  })

  it('siempre retorna 2 caracteres y tiene fallback para vacíos', () => {
    expect(bankInitials(null)).toBe('??')
    expect(bankInitials(undefined)).toBe('??')
    expect(bankInitials('   ')).toBe('??')
    expect(bankInitials('---')).toBe('??')
    for (const sample of ['BCI', 'Banco de Chile', 'Itaú', null, '']) {
      expect(bankInitials(sample)).toHaveLength(2)
    }
  })
})

describe('bankFallbackColor', () => {
  it('es estable y determinista por nombre', () => {
    expect(bankFallbackColor('Banco Santander')).toBe(bankFallbackColor('Banco Santander'))
    expect(bankFallbackColor('banco santander')).toBe(bankFallbackColor('Banco Santander'))
    expect(bankFallbackColor('Banco Santander')).toMatch(/^#[0-9A-F]{6}$/)
  })
})

describe('SVGs de bancos en public/banks', () => {
  it('existen los 10 SVGs con viewBox 0 0 64 64 y dimensiones cuadradas', () => {
    expect(BANK_SLUGS).toHaveLength(10)
    for (const slug of BANK_SLUGS) {
      const filePath = path.join(process.cwd(), 'public', 'banks', `${slug}.svg`)
      expect(existsSync(filePath)).toBe(true)
      const svg = readFileSync(filePath, 'utf8')
      expect(svg).toContain('viewBox="0 0 64 64"')
      expect(svg).toContain('width="64"')
      expect(svg).toContain('height="64"')
    }
  })
})
