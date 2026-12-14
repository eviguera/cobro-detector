import { z } from 'zod'

/**
 * Esquemas de validación (zod) para inputs de usuario en el cliente.
 *
 * El servidor sigue siendo la fuente de verdad: estos esquemas son la primera
 * línea en el navegador para rechazar rangos, longitudes y tipos inválidos
 * antes de enviar nada a auth de Supabase o a los microservicios.
 *
 * Mensajes pensados para mostrarse al usuario (accesibles, sin jerga técnica,
 * sin revelar si un email existe).
 */

const EMAIL_MAX = 254

export const emailField = z
  .string({ error: 'Ingresa tu email.' })
  .trim()
  .toLowerCase()
  .min(3, 'Ingresa tu email.')
  .max(EMAIL_MAX, 'El email es demasiado largo.')
  .pipe(z.email({ message: 'Ingresa un email válido, por ejemplo tu@empresa.cl.' }))

export const passwordField = z
  .string({ error: 'Ingresa tu contraseña.' })
  .min(6, 'La contraseña debe tener al menos 6 caracteres.')
  .max(72, 'La contraseña no puede superar 72 caracteres.')

export const nameField = z
  .string({ error: 'Ingresa tu nombre.' })
  .trim()
  .min(2, 'Tu nombre debe tener al menos 2 caracteres.')
  .max(80, 'El nombre no puede superar 80 caracteres.')

export const optionalNameField = z
  .string()
  .trim()
  .max(80, 'No puede superar 80 caracteres.')
  .optional()
  .or(z.literal(''))

export const loginSchema = z.object({
  email: emailField,
  password: passwordField,
})

export const forgotSchema = z.object({
  email: emailField,
})

export const resetSchema = z
  .object({
    password: passwordField,
    confirmPassword: z.string({ error: 'Repite la contraseña.' }),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Las contraseñas no coinciden.',
  })

export const registerSchema = z
  .object({
    fullName: nameField,
    businessName: optionalNameField,
    email: emailField,
    password: passwordField,
    confirmPassword: z.string({ error: 'Repite la contraseña.' }),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Las contraseñas no coinciden.',
  })

export type LoginInput = z.infer<typeof loginSchema>
export type ForgotInput = z.infer<typeof forgotSchema>
export type ResetInput = z.infer<typeof resetSchema>
export type RegisterInput = z.infer<typeof registerSchema>
