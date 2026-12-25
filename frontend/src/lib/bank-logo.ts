export const BANK_SLUGS = [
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

export type BankSlug = (typeof BANK_SLUGS)[number]

// Claves sin acentos ni separadores (minúsculas alfanuméricas) → slug canónico
const SLUG_BY_COMPACT_NAME: Record<string, BankSlug> = {
  santander: 'santander',
  bancosantander: 'santander',
  bci: 'bci',
  bancobci: 'bci',
  chile: 'chile',
  bancodechile: 'chile',
  estado: 'estado',
  bancoestado: 'estado',
  itau: 'itau',
  bancoitau: 'itau',
  scotiabank: 'scotiabank',
  scotia: 'scotiabank',
  bancoscotiabank: 'scotiabank',
  security: 'security',
  bancosecurity: 'security',
  falabella: 'falabella',
  bancofalabella: 'falabella',
  ripley: 'ripley',
  bancoripley: 'ripley',
  corpbanca: 'corpbanca',
  bancocorpbanca: 'corpbanca',
}

// Orden de prioridad para nombres compuestos (p. ej. "Santander Chile" → santander, no chile)
const KEYWORD_PRIORITY: ReadonlyArray<readonly [string, BankSlug]> = [
  ['santander', 'santander'],
  ['bci', 'bci'],
  ['estado', 'estado'],
  ['itau', 'itau'],
  ['scotiabank', 'scotiabank'],
  ['scotia', 'scotiabank'],
  ['security', 'security'],
  ['falabella', 'falabella'],
  ['ripley', 'ripley'],
  ['corpbanca', 'corpbanca'],
  ['chile', 'chile'],
]

function normalizeAscii(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

export function bankSlugFromName(name?: string | null): BankSlug | null {
  if (!name || typeof name !== 'string') return null

  const compact = normalizeAscii(name).replace(/[^a-z0-9]+/g, '')
  if (!compact) return null

  const exact = SLUG_BY_COMPACT_NAME[compact]
  if (exact) return exact

  for (const [keyword, slug] of KEYWORD_PRIORITY) {
    if (compact.includes(keyword)) return slug
  }

  return null
}

export function bankInitials(name?: string | null): string {
  if (!name || typeof name !== 'string') return '??'

  const words = normalizeAscii(name)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)

  if (words.length === 0) return '??'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()

  return `${words[0][0]}${words[1][0]}`.toUpperCase()
}

// Paleta oscura con contraste >= 4.5:1 sobre texto blanco (WCAG AA)
const FALLBACK_COLORS = [
  '#1E3A8A',
  '#7C2D12',
  '#065F46',
  '#5B21B6',
  '#9F1239',
  '#155E75',
  '#92400E',
  '#3730A3',
  '#3F6212',
  '#6D28D9',
] as const

export function bankFallbackColor(name?: string | null): string {
  const normalized = normalizeAscii((name ?? '').trim()) || 'banco'
  let hash = 5381
  for (let i = 0; i < normalized.length; i++) {
    hash = ((hash << 5) + hash + normalized.charCodeAt(i)) >>> 0
  }
  return FALLBACK_COLORS[hash % FALLBACK_COLORS.length]
}
