import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/skeleton'

export default function PreciosLoading() {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-3 w-72" />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <Card key={i} className="p-6">
            <Skeleton className="h-5 w-24" />
            <Skeleton className="mt-4 h-8 w-20" />
            <Skeleton className="mt-2 h-3 w-40" />
            <Skeleton className="mt-6 h-10 w-full" />
          </Card>
        ))}
      </div>
    </div>
  )
}
