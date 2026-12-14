'use client'

import dynamic from 'next/dynamic'
import { Skeleton } from '@/components/skeleton'
import type { ActivityChartProps, RecoveryChartProps } from './dashboard-charts-inner'

/**
 * recharts se carga de forma diferida (solo en el cliente) para no enviar la
 * librería de gráficos en el bundle inicial del dashboard. El skeleton reserva
 * la misma altura que el gráfico real para evitar layout shift.
 */

const RecoveryChartDynamic = dynamic(
  () => import('./dashboard-charts-inner').then((mod) => mod.RecoveryChartInner),
  {
    ssr: false,
    loading: () => (
      <div role="status" aria-label="Cargando gráfico de recuperación">
        <Skeleton className="h-[220px] w-full" />
      </div>
    ),
  }
)

const ActivityChartDynamic = dynamic(
  () => import('./dashboard-charts-inner').then((mod) => mod.ActivityChartInner),
  {
    ssr: false,
    loading: () => (
      <div role="status" aria-label="Cargando gráfico de actividad">
        <Skeleton className="h-[180px] w-full" />
      </div>
    ),
  }
)

export type { ActivityChartProps, RecoveryChartProps }

export function RecoveryChart({ data }: RecoveryChartProps) {
  return <RecoveryChartDynamic data={data} />
}

export function ActivityChart({ data }: ActivityChartProps) {
  return <ActivityChartDynamic data={data} />
}
