import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/skeleton'

/**
 * Skeleton de /analisis: refleja el paso de subida (tarjeta de archivo +
 * "bancos compatibles") y la lista de pasos del análisis que se muestra a la
 * derecha, para que el layout no salte cuando el cliente hidrata.
 */
export default function AnalisisLoading() {
  return (
    <div
      className="animate-fade-in space-y-6"
      role="status"
      aria-busy="true"
      aria-label="Cargando nuevo análisis"
    >
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-8 rounded-lg" />
          <div className="space-y-2">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-7 w-52" />
          </div>
        </div>
        <Skeleton className="h-4 w-full max-w-2xl" />
        <Skeleton className="h-6 w-44 rounded-full" />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
        <div>
          {/* Zona de arrastre del archivo */}
          <Card className="flex min-h-[260px] flex-col items-center justify-center border-2 border-dashed p-8 text-center sm:min-h-[300px] sm:p-12">
            <Skeleton className="h-16 w-16 rounded-2xl" />
            <Skeleton className="mt-5 h-5 w-56 max-w-full" />
            <Skeleton className="mt-2 h-4 w-64 max-w-full" />
          </Card>
          <Skeleton className="mt-2 h-3 w-72 max-w-full" />

          {/* Bancos compatibles */}
          <Card className="mt-6 p-4">
            <Skeleton className="h-3 w-36" />
            <div className="mt-3 flex flex-wrap gap-1.5">
              {Array.from({ length: 9 }).map((_, index) => (
                <Skeleton key={index} className="h-6 w-20 rounded-md" />
              ))}
            </div>
            <Skeleton className="mt-4 h-3.5 w-48" />
          </Card>
        </div>

        <aside className="space-y-4">
          <Card className="p-5">
            <Skeleton className="h-4 w-40" />
            <div className="mt-3 space-y-2">
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-5/6" />
            </div>
            <Skeleton className="mt-4 h-10 w-full rounded-xl" />
          </Card>

          <Card className="p-5">
            <Skeleton className="h-3 w-28" />
            <ul className="mt-3 space-y-2.5">
              {Array.from({ length: 4 }).map((_, index) => (
                <li key={index} className="flex items-center gap-2">
                  <Skeleton className="h-3.5 w-3.5 shrink-0 rounded-full" />
                  <Skeleton className="h-3 w-full max-w-[220px]" />
                </li>
              ))}
            </ul>
          </Card>

          <Card className="flex items-center gap-2.5 p-4">
            <Skeleton className="h-3.5 w-3.5 shrink-0 rounded-full" />
            <Skeleton className="h-3 w-full" />
          </Card>
        </aside>
      </div>
    </div>
  )
}
