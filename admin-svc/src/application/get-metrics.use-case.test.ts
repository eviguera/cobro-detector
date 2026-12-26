import { describe, it, expect, vi } from 'vitest'
import { GetMetricsUseCase } from './get-metrics.use-case.js'
import type { MetricsRepository, DashboardMetrics } from '../domain/ports/metrics.repository.port.js'

const emptyNorthStar: DashboardMetrics['northStar'] = {
  currency: 'CLP',
  monthBasis: 'first_action_at_utc',
  totalAmount: 0,
  totalAnalyses: 0,
  byMonth: [],
  byMonthAndBank: [],
}

function mockMetricsRepository(overrides?: Partial<MetricsRepository>): MetricsRepository {
  return {
    getDashboardMetrics: vi.fn().mockResolvedValue({
      totalUsers: 100,
      totalAnalyses: 500,
      totalAnomalies: 25,
      totalRecovered: 500000,
      revenue: 1500000,
      activeUsers: 45,
      northStar: {
        currency: 'CLP',
        monthBasis: 'first_action_at_utc',
        totalAmount: 420000,
        totalAnalyses: 12,
        byMonth: [{ month: '2026-05', amount: 420000, analysesCount: 12 }],
        byMonthAndBank: [
          { month: '2026-05', bank: 'BCI', amount: 420000, analysesCount: 12 },
        ],
      },
    } satisfies DashboardMetrics),
    getSystemHealth: vi.fn(),
    ...overrides,
  }
}

describe('GetMetricsUseCase', () => {
  it('returns dashboard metrics from repository', async () => {
    const repo = mockMetricsRepository()
    const useCase = new GetMetricsUseCase(repo)

    const result = await useCase.execute()

    expect(result).toEqual<DashboardMetrics>({
      totalUsers: 100,
      totalAnalyses: 500,
      totalAnomalies: 25,
      totalRecovered: 500000,
      revenue: 1500000,
      activeUsers: 45,
      northStar: {
        currency: 'CLP',
        monthBasis: 'first_action_at_utc',
        totalAmount: 420000,
        totalAnalyses: 12,
        byMonth: [{ month: '2026-05', amount: 420000, analysesCount: 12 }],
        byMonthAndBank: [
          { month: '2026-05', bank: 'BCI', amount: 420000, analysesCount: 12 },
        ],
      },
    })
    expect(repo.getDashboardMetrics).toHaveBeenCalledOnce()
  })

  it('delegates to repository.getDashboardMetrics', async () => {
    const repo = mockMetricsRepository()
    const useCase = new GetMetricsUseCase(repo)

    await useCase.execute()

    expect(repo.getDashboardMetrics).toHaveBeenCalledWith()
  })

  it('propagates repository data as-is (incluyendo northStar)', async () => {
    const customMetrics: DashboardMetrics = {
      totalUsers: 0,
      totalAnalyses: 0,
      totalAnomalies: 0,
      totalRecovered: 0,
      revenue: 0,
      activeUsers: 0,
      northStar: emptyNorthStar,
    }
    const repo = mockMetricsRepository({ getDashboardMetrics: vi.fn().mockResolvedValue(customMetrics) })
    const useCase = new GetMetricsUseCase(repo)

    const result = await useCase.execute()

    expect(result).toBe(customMetrics)
  })
})
