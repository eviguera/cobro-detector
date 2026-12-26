import type { NorthStarMetrics } from '../north-star.js'

export type {
  NorthStarMetrics,
  NorthStarMonthBucket,
  NorthStarMonthBankBucket,
} from '../north-star.js'

export interface DashboardMetrics {
  totalUsers: number
  totalAnalyses: number
  totalAnomalies: number
  totalRecovered: number
  revenue: number
  activeUsers: number
  /** North-star: monto recuperable neto llevado a acción por mes y banco (Item 27). */
  northStar: NorthStarMetrics
}

export interface SystemHealth {
  status: 'healthy' | 'degraded' | 'down'
  lastQueueCheck: string | null
  groqStatus: 'operational' | 'degraded' | 'down'
  databaseSize: string
}

export interface MetricsRepository {
  getDashboardMetrics(): Promise<DashboardMetrics>
  getSystemHealth(): Promise<SystemHealth>
}
