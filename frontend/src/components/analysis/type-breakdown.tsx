'use client'

import dynamic from 'next/dynamic'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/skeleton'
import type { TypeBreakdownProps } from './type-breakdown-inner'

/** recharts se carga de forma diferida (solo en el cliente). */
const TypeBreakdownDynamic = dynamic(
  () => import('./type-breakdown-inner').then((mod) => mod.TypeBreakdownInner),
  {
    ssr: false,
    loading: () => (
      <Card
        className="flex h-full flex-col p-5 sm:p-6"
        role="status"
        aria-label="Cargando composición del monto"
      >
        <div className="mb-5 space-y-2">
          <Skeleton className="h-4 w-44" />
          <Skeleton className="h-3 w-56" />
        </div>
        <Skeleton className="min-h-[210px] w-full flex-1" />
        <Skeleton className="mt-4 h-3 w-full" />
      </Card>
    ),
  }
)

export type { TypeBreakdownProps }

export function TypeBreakdown({ groups }: TypeBreakdownProps) {
  if (groups.length === 0) return null
  return <TypeBreakdownDynamic groups={groups} />
}
