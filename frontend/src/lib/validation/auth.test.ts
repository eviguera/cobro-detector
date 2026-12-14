import { loginSchema, registerSchema, forgotSchema, resetSchema } from './auth'
import { getFieldErrors, firstErrorMessage } from './parse'

describe('validación de auth (zod)', () => {
  describe('loginSchema', () => {
    it('acepta credenciales válidas', () => {
      const result = loginSchema.safeParse({
        email: '  Juan@Empresa.CL ',
        password: 'secreto1',
      })
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.email).toBe('juan@empresa.cl')
      }
    })

    it('rechaza email malformado con mensaje accesible', () => {
      const result = loginSchema.safeParse({ email: 'no-es-un-email', password: 'secreto1' })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(getFieldErrors(result.error).email).toMatch(/email válido/i)
      }
    })

    it('rechaza email demasiado largo (type/rango)', () => {
      const email = `${'a'.repeat(250)}@cobrodetector.cl`
      const result = loginSchema.safeParse({ email, password: 'secreto1' })
      expect(result.success).toBe(false)
    })

    it('rechaza contraseña menor a 6 caracteres (longitud)', () => {
      const result = loginSchema.safeParse({ email: 'a@b.cl', password: '12345' })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(getFieldErrors(result.error).password).toMatch(/al menos 6/i)
      }
    })

    it('rechaza tipos incorrectos (no string)', () => {
      const result = loginSchema.safeParse({ email: 123, password: null })
      expect(result.success).toBe(false)
    })
  })

  describe('registerSchema', () => {
    const valid = {
      fullName: 'Juan Pérez',
      businessName: 'Carnicería El Principal',
      email: 'juan@empresa.cl',
      password: 'secreto1',
      confirmPassword: 'secreto1',
    }

    it('acepta registro completo válido', () => {
      expect(registerSchema.safeParse(valid).success).toBe(true)
    })

    it('businessName es opcional', () => {
      expect(registerSchema.safeParse({ ...valid, businessName: '' }).success).toBe(true)
    })

    it('rechaza contraseñas que no coinciden', () => {
      const result = registerSchema.safeParse({ ...valid, confirmPassword: 'otra-clave' })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(getFieldErrors(result.error).confirmPassword).toMatch(/no coinciden/i)
      }
    })

    it('rechaza nombre de 1 carácter (longitud)', () => {
      const result = registerSchema.safeParse({ ...valid, fullName: 'J' })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(getFieldErrors(result.error).fullName).toMatch(/al menos 2/i)
      }
    })

    it('rechaza nombre mayor a 80 caracteres', () => {
      const result = registerSchema.safeParse({ ...valid, fullName: 'a'.repeat(81) })
      expect(result.success).toBe(false)
    })

    it('businessName no puede superar 80 caracteres', () => {
      const result = registerSchema.safeParse({ ...valid, businessName: 'b'.repeat(81) })
      expect(result.success).toBe(false)
    })
  })

  describe('forgotSchema', () => {
    it('acepta email válido', () => {
      expect(forgotSchema.safeParse({ email: 'a@b.cl' }).success).toBe(true)
    })

    it('rechaza email vacío', () => {
      const result = forgotSchema.safeParse({ email: '   ' })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(firstErrorMessage(result.error)).toMatch(/email/i)
      }
    })
  })

  describe('resetSchema', () => {
    it('acepta contraseñas coincidentes de 6+ caracteres', () => {
      expect(
        resetSchema.safeParse({ password: 'nueva-clave', confirmPassword: 'nueva-clave' }).success
      ).toBe(true)
    })

    it('rechaza si no coinciden', () => {
      const result = resetSchema.safeParse({ password: 'nueva-clave', confirmPassword: 'otra' })
      expect(result.success).toBe(false)
    })

    it('rechaza contraseña corta', () => {
      const result = resetSchema.safeParse({ password: '12345', confirmPassword: '12345' })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(getFieldErrors(result.error).password).toMatch(/al menos 6/i)
      }
    })
  })
})
