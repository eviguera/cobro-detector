import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { formatCLP } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Card, CardHeader, CardContent } from '@/components/ui/card'
import Link from 'next/link'
import { ArrowLeft, Users, FileSearch, AlertTriangle, DollarSign, TrendingUp } from 'lucide-react'
import { BankLogo } from '@/components/bank-logo'

export const metadata: Metadata = { title: 'Administración' }

export default async function AdminPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: profile } = await supabase.from('profiles').select('is_admin').eq('id', user.id).single()
  if (!profile?.is_admin) redirect('/dashboard')

  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()

  const [
    { count: usersCount },
    { count: analysesCount },
    { count: anomaliesCount },
    { count: weekCount },
    { data: metrics },
  ] = await Promise.all([
    supabase.from('profiles').select('id', { count: 'exact', head: true }),
    supabase.from('analyses').select('id', { count: 'exact', head: true }),
    supabase.from('anomalies').select('id', { count: 'exact', head: true }),
    supabase.from('analyses').select('id', { count: 'exact', head: true }).gte('created_at', weekAgo),
    supabase.rpc('get_admin_dashboard_metrics'),
  ])

  const revenue = (metrics as { revenue?: number } | null)?.revenue ?? 0

  const { data: recentAnalyses } = await supabase.from('analyses')
    .select('id, file_name, bank, anomalies_count, recoverable_amount, status, created_at')
    .order('created_at', { ascending: false })
    .limit(10)

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Link href="/dashboard" className="p-2 rounded-xl hover:bg-secondary transition-colors">
          <ArrowLeft className="w-5 h-5 text-muted-foreground" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-foreground">Panel de Administración</h1>
          <p className="text-sm text-muted-foreground">Métricas globales del sistema</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-5">
          <Users className="w-5 h-5 text-blue-500 mb-2" />
          <p className="text-2xl font-bold">{usersCount || 0}</p>
          <p className="text-xs text-muted-foreground">Usuarios</p>
        </Card>
        <Card className="p-5">
          <FileSearch className="w-5 h-5 text-emerald-500 mb-2" />
          <p className="text-2xl font-bold">{analysesCount || 0}</p>
          <p className="text-xs text-muted-foreground">Análisis totales</p>
        </Card>
        <Card className="p-5">
          <AlertTriangle className="w-5 h-5 text-amber-500 mb-2" />
          <p className="text-2xl font-bold">{anomaliesCount || 0}</p>
          <p className="text-xs text-muted-foreground">Anomalías detectadas</p>
        </Card>
        <Card className="p-5">
          <DollarSign className="w-5 h-5 text-green-500 mb-2" />
          <p className="text-2xl font-bold">{formatCLP(revenue)}</p>
          <p className="text-xs text-muted-foreground">Ingresos</p>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-blue-500" />
              <h2 className="font-semibold">Actividad Reciente</h2>
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold mb-1">{weekCount || 0}</p>
            <p className="text-sm text-muted-foreground">análisis en los últimos 7 días</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="font-semibold">Últimos Análisis</h2>
          </CardHeader>
          <CardContent>
            <div className="space-y-2 max-h-64 overflow-y-auto">
            {(recentAnalyses || []).map((a) => (
              <div key={a.id} className="flex flex-col gap-2 text-sm p-2 rounded-lg hover:bg-secondary sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-foreground">{a.file_name}</p>
                  <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                    <BankLogo bank={a.bank} size={32} decorative />
                    <span className="truncate">{a.bank || '—'} · {new Date(a.created_at).toLocaleDateString('es-CL')}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 sm:text-right sm:ml-3 sm:flex-shrink-0">
                  <Badge variant={a.status === 'completed' ? 'success' : a.status === 'error' ? 'destructive' : 'secondary'}>
                    {a.status}
                  </Badge>
                  {a.anomalies_count ? <p className="text-xs text-muted-foreground">{a.anomalies_count} anomalías</p> : null}
                </div>
              </div>
            ))}
          </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
