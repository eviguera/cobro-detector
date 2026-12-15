import type { FastifyInstance } from 'fastify'

export interface MetricsSnapshot {
  totalRequests: number
  statusClasses: {
    '2xx': number
    '4xx': number
    '5xx': number
  }
  totalDurationMs: number
  lastDurationMs: number
}

/** Contadores en proceso por servicio (sin dependencias de Prometheus). */
export class ProcessMetrics {
  private totalRequests = 0
  private status2xx = 0
  private status4xx = 0
  private status5xx = 0
  private totalDurationMs = 0
  private lastDurationMs = 0

  record(statusCode: number, durationMs: number): void {
    this.totalRequests += 1
    if (statusCode >= 200 && statusCode < 300) {
      this.status2xx += 1
    } else if (statusCode >= 400 && statusCode < 500) {
      this.status4xx += 1
    } else if (statusCode >= 500 && statusCode < 600) {
      this.status5xx += 1
    }
    const safeDuration = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0
    this.totalDurationMs += safeDuration
    this.lastDurationMs = safeDuration
  }

  snapshot(): MetricsSnapshot {
    return {
      totalRequests: this.totalRequests,
      statusClasses: {
        '2xx': this.status2xx,
        '4xx': this.status4xx,
        '5xx': this.status5xx,
      },
      totalDurationMs: Math.round(this.totalDurationMs * 100) / 100,
      lastDurationMs: Math.round(this.lastDurationMs * 100) / 100,
    }
  }

  reset(): void {
    this.totalRequests = 0
    this.status2xx = 0
    this.status4xx = 0
    this.status5xx = 0
    this.totalDurationMs = 0
    this.lastDurationMs = 0
  }
}

/** Hook onResponse junto al logging: suma requests, clases de status y duración. */
export function registerProcessMetrics(app: FastifyInstance, metrics: ProcessMetrics): void {
  app.addHook('onResponse', async (_request, reply) => {
    metrics.record(reply.statusCode, reply.elapsedTime)
  })
}
