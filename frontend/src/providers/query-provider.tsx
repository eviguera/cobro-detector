'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'

/**
 * Proveedor de TanStack Query para la app.
 *
 * - Se crea un QueryClient estable por instancia de componente (useState con
 *   lazy init) para evitar recrearlo en cada render y para no compartir estado
 *   entre SSR/CSR de forma incorrecta.
 * - staleTime por defecto: 30s (datos de microservicios cambian poco).
 * - gcTime: 5min (cache en memoria).
 */
export function QueryProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            gcTime: 5 * 60 * 1000,
            retry: 1,
            refetchOnWindowFocus: false,
          },
          mutations: {
            retry: 0,
          },
        },
      })
  )

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
}
