import { BANKS } from './constants'

/** Slugs canónicos de logos disponibles en public/banks/<slug>.svg. */
export const BANK_LOGO_SLUGS = [
  'santander',
  'bci',
  'chile',
  'estado',
  'itau',
  'scotiabank',
  'security',
  'falabella',
  'ripley',
  'corpbanca',
] as const

export type BankLogoSlug = (typeof BANK_LOGO_SLUGS)[number]

const SLUG_ALIASES: Record<string, string> = {
  scotia: 'scotiabank',
}

// Paleta oscura/saturada con contraste AA (>= 4.5:1) sobre texto blanco.
const FALLBACK_COLORS = [
  '#B91C1C',
  '#1D4ED8',
  '#0F766E',
  '#6D28D9',
  '#BE185D',
  '#92400E',
  '#4338CA',
  '#166534',
  '#155E75',
  '#9F1239',
] as const

function normalizeBankName(name: string | null | undefined): string {
  if (!name) return ''
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function canonicalSlugFromKey(key: string): string {
  const normalizedKey = normalizeBankName(key).replace(/\s+/g, '')
  return SLUG_ALIASES[normalizedKey] ?? normalizedKey
}

const SLUG_BY_NAME = new Map<string, string>()

for (const [keyword, displayName] of Object.entries(BANKS)) {
  const slug = canonicalSlugFromKey(keyword)
  SLUG_BY_NAME.set(normalizeBankName(keyword), slug)
  SLUG_BY_NAME.set(normalizeBankName(displayName), slug)
}

// Variantes frecuentes en formularios, archivos y registros históricos.
const EXTRA_ALIASES: Record<string, string> = {
  'banco bci': 'bci',
  'banco estado': 'estado',
  'banco itau': 'itau',
  'banco scotiabank': 'scotiabank',
  'banco corpbanca': 'corpbanca',
}
for (const [alias, slug] of Object.entries(EXTRA_ALIASES)) {
  SLUG_BY_NAME.set(alias, slug)
}

/**
 * Resuelve el slug del logo (/banks/<slug>.svg) desde display name, keyword o slug.
 * Normaliza mayúsculas, acentos y espacios. Retorna null si el banco no se reconoce.
 */
export function bankSlugFromName(name: string | null | undefined): string | null {
  const normalized = normalizeBankName(name)
  if (!normalized) return null
  return SLUG_BY_NAME.get(normalized) ?? SLUG_BY_NAME.get(normalized.replace(/\s+/g, '')) ?? null
}

/** Dos iniciales del banco (o '?' si el nombre está vacío). */
export function bankInitials(name: string | null | undefined): string {
  const trimmed = name?.trim() ?? ''
  if (!trimmed) return '?'
  const words = trimmed.split(/\s+/).filter(Boolean)
  if (words.length >= 2) {
    return `${words[0].charAt(0)}${words[1].charAt(0)}`.toUpperCase()
  }
  return words[0].slice(0, 2).toUpperCase()
}

/** Color hexadecimal estable por hash del nombre para el fallback con iniciales. */
export function bankColorFromName(name: string | null | undefined): string {
  const input = normalizeBankName(name) || (name ?? '').trim().toLowerCase()
  let hash = 2166136261
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return FALLBACK_COLORS[(hash >>> 0) % FALLBACK_COLORS.length]
}
