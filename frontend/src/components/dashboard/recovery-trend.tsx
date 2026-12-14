'use client'

import dynamic from 'next/dynamic'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/skeleton'
import type { RecoveryTrendProps, TrendPoint } from './recovery-trend-inner'

/** recharts se carga de forma diferida (solo en el cliente). */
const RecoveryTrendDynamic = dynamic(
  () => import('./recovery-trend-inner').then((mod) => mod.RecoveryTrendInner),
  {
    ssr: false,
    loading: () => (
      <Card
        className="p-5 sm:p-6"
        role="status"
        aria-label="Cargando evolución del monto recuperable"
      >
        <div className="mb-5 space-y-2">
          <Skeleton className="h-3 w-40" />
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-3 w-48" />
        </div>
        <Skeleton className="h-48 w-full" />
      </Card>
    ),
  }
)

export type { RecoveryTrendProps, TrendPoint }

export function RecoveryTrend({ data, total }: RecoveryTrendProps) {
  if (data.length === 0) return null
  return <RecoveryTrendDynamic data={data} total={total} />
}
