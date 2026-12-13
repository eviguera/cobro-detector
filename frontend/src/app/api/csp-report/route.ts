import { NextResponse } from 'next/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Receptor de reportes de violaciones de CSP (report-uri). No bloquea la
 * respuesta del navegador; solo registra para observabilidad. Se mantiene
 * liviano para no afectar el rendimiento.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = await request.json().catch(() => null)
    if (body && process.env.NODE_ENV !== 'production') {
      console.warn('[csp-report]', JSON.stringify(body).slice(0, 500))
    }
  } catch {
    // Ignorar bodies malformados: el navegador puede enviar reportes parciales.
  }
  return new NextResponse(null, { status: 204 })
}