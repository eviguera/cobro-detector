'use client'

import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/**
 * Estado de UI (no de negocio) compartido entre componentes.
 *
 * Regla: solo filtros, selección, columnas y preferencias visuales.
 * NUNCA datos de negocio (análisis, créditos, usuarios) — esos van a TanStack Query.
 *
 * Persiste en localStorage (clave 'cobro-ui') para sobrevivir recargas.
 */
interface UiState {
  // Historial
  historialSearch: string
  historialPeriod: '30d' | '90d' | '1y' | 'all'
  historialPage: number
  // Columnas visibles en tablas (por tabla)
  visibleColumns: Record<string, string[]>
  // Tema de gráficos (auto/dark/light)
  chartTheme: 'auto' | 'dark' | 'light'
  // Acciones
  setHistorialSearch: (q: string) => void
  setHistorialPeriod: (p: UiState['historialPeriod']) => void
  setHistorialPage: (n: number) => void
  toggleColumn: (table: string, column: string) => void
  setChartTheme: (t: UiState['chartTheme']) => void
  resetFilters: () => void
}

const initial = {
  historialSearch: '',
  historialPeriod: '90d' as const,
  historialPage: 1,
  visibleColumns: {},
  chartTheme: 'auto' as const,
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      ...initial,
      setHistorialSearch: (q) => set({ historialSearch: q, historialPage: 1 }),
      setHistorialPeriod: (p) => set({ historialPeriod: p, historialPage: 1 }),
      setHistorialPage: (n) => set({ historialPage: n }),
      toggleColumn: (table, column) =>
        set((state) => {
          const cols = state.visibleColumns[table] ?? []
          const next = cols.includes(column) ? cols.filter((c) => c !== column) : [...cols, column]
          return { visibleColumns: { ...state.visibleColumns, [table]: next } }
        }),
      setChartTheme: (t) => set({ chartTheme: t }),
      resetFilters: () => set({ historialSearch: '', historialPeriod: '90d', historialPage: 1 }),
    }),
    { name: 'cobro-ui' }
  )
)
