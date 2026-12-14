export default function BlogLoading() {
  return (
    <div
      className="min-h-screen bg-background"
      role="status"
      aria-busy="true"
      aria-label="Cargando blog"
    >
      <div className="mx-auto max-w-4xl px-4 py-16 lg:py-24" aria-hidden="true">
        <div className="mb-16 space-y-3 text-center">
          <div className="mx-auto h-9 w-72 max-w-full animate-pulse-subtle rounded bg-secondary" />
          <div className="mx-auto h-4 w-96 max-w-full animate-pulse-subtle rounded bg-secondary" />
        </div>
        <div className="grid gap-8">
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="animate-pulse-subtle rounded-2xl border border-border bg-card p-6 lg:p-8">
              <div className="h-5 w-3/4 rounded bg-secondary" />
              <div className="mt-3 h-3 w-full rounded bg-secondary/70" />
              <div className="mt-2 h-3 w-2/3 rounded bg-secondary/70" />
              <div className="mt-5 flex gap-3">
                <div className="h-3 w-24 rounded bg-secondary/60" />
                <div className="h-3 w-24 rounded bg-secondary/60" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
