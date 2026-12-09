import { Skeleton } from '@/components/skeleton'

export default function PreciosLoading() {
  return (
    <div className="space-y-6" role="status" aria-busy="true" aria-label="Cargando precios">
      <div className="space-y-3">
        <Skeleton className="h-3 w-16" />
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-72 w-full rounded-2xl" />
        ))}
      </div>
    </div>
  )
}
