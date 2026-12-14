export default function AuthLoading() {
  return (
    <div
      className="flex min-h-screen items-center justify-center bg-background px-4"
      role="status"
      aria-busy="true"
      aria-label="Cargando acceso"
    >
      <div className="w-full max-w-sm space-y-5" aria-hidden="true">
        <div className="mb-8 flex items-center justify-between lg:hidden">
          <div className="flex items-center gap-2">
            <div className="h-8 w-8 animate-pulse-subtle rounded-lg bg-secondary" />
            <div className="h-4 w-32 animate-pulse-subtle rounded bg-secondary" />
          </div>
          <div className="h-3 w-20 animate-pulse-subtle rounded bg-secondary" />
        </div>
        <div className="h-6 w-44 animate-pulse-subtle rounded bg-secondary" />
        <div className="h-3 w-56 max-w-full animate-pulse-subtle rounded bg-secondary" />
        <div className="space-y-4 pt-2">
          <div className="space-y-1.5">
            <div className="h-4 w-14 animate-pulse-subtle rounded bg-secondary" />
            <div className="h-11 w-full animate-pulse-subtle rounded-xl bg-secondary/70" />
          </div>
          <div className="space-y-1.5">
            <div className="h-4 w-20 animate-pulse-subtle rounded bg-secondary" />
            <div className="h-11 w-full animate-pulse-subtle rounded-xl bg-secondary/70" />
          </div>
          <div className="h-11 w-full animate-pulse-subtle rounded-xl bg-primary/70" />
        </div>
      </div>
    </div>
  )
}
