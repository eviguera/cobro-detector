import { safeNextPath } from './safe-next-path'

describe('safeNextPath', () => {
  it('usa /dashboard por defecto', () => {
    expect(safeNextPath(null)).toBe('/dashboard')
    expect(safeNextPath('')).toBe('/dashboard')
  })

  it('acepta rutas internas', () => {
    expect(safeNextPath('/historial')).toBe('/historial')
    expect(safeNextPath('/historial/abc?x=1')).toBe('/historial/abc?x=1')
  })

  it('rechaza URLs absolutas y protocol-relative', () => {
    expect(safeNextPath('https://evil.com')).toBe('/dashboard')
    expect(safeNextPath('//evil.com')).toBe('/dashboard')
    expect(safeNextPath('javascript:alert(1)')).toBe('/dashboard')
  })

  it('rechaza backslashes y caracteres de control', () => {
    expect(safeNextPath('/foo\\bar')).toBe('/dashboard')
    expect(safeNextPath('/foo\nbar')).toBe('/dashboard')
  })
})