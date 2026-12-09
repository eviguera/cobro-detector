import { Skeleton, StatCardSkeleton, ChartSkeleton } from '@/components/skeleton'

export default function AnalyticsLoading() {
  return (
    <div className="space-y-6" role="status" aria-busy="true" aria-label="Cargando analítica">
      <div className="space-y-3">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-9 w-56" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <StatCardSkeleton key={i} />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartSkeleton />
        <ChartSkeleton />
      </div>
    </div>
  )
}
