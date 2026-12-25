import { describe, it, expect, vi, afterAll, beforeAll, beforeEach } from 'vitest'
import { Redis } from 'ioredis'
import type { Logger } from 'pino'
import { RedisAnalysisQueue } from './adapters/redis-queue.adapter.js'
import { QueueWorker } from './queue-worker.js'
import { TransientJobError, type AnalysisJobProcessor } from './analysis-job.processor.js'
import type { QueueJob } from '../domain/ports/queue.port.js'

/**
 * Integración worker + cola Redis real. Verifica el contrato completo
 * claim/ack/retry/DLQ/reaper y apagado elegante (el camino que usa SIGTERM
 * en src/worker.ts: signal -> worker.stop() -> ack del in-flight -> exit 0).
 *
 * Corre solo si REDIS_TEST_URL está definida:
 *   REDIS_TEST_URL=redis://localhost:6379 npm test
 */
const redisUrl = process.env.REDIS_TEST_URL

function makeJob(analysisId: string): QueueJob {
  return {
    userId: 'user-1',
    fileName: 'cartola.csv',
    filePath: 'https://supabase.co/storage/analysis-files/x.enc',
    fileType: 'text/csv',
    companyId: null,
    analysisId,
  }
}

function fakeLogger(): Logger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn(() => fakeLogger()),
  } as unknown as Logger
}

function makeProcessor(impl: (job: QueueJob) => Promise<void>): AnalysisJobProcessor {
  return {
    process: vi.fn(impl),
    failTerminal: vi.fn(async () => {}),
  } as unknown as AnalysisJobProcessor
}

describe.skipIf(!redisUrl)('QueueWorker + Redis real (integración)', () => {
  let redis: Redis
  let queue: RedisAnalysisQueue

  const keys = {
    queue: 'test:wq:queue',
    processing: 'test:wq:processing',
    dead: 'test:wq:dlq',
    enqueuedPrefix: 'test:wq:enqueued',
  }

  async function cleanKeys(): Promise<void> {
    await redis.del(...Object.values(keys))
    const dedupeKeys = await redis.keys(`${keys.enqueuedPrefix}:*`)
    if (dedupeKeys.length > 0) await redis.del(...dedupeKeys)
  }

  beforeAll(async () => {
    redis = new Redis(redisUrl as string)
    queue = new RedisAnalysisQueue(redis, keys)
    await cleanKeys()
  })

  beforeEach(async () => {
    await cleanKeys()
  })

  afterAll(async () => {
    await cleanKeys()
    await redis.quit()
  })

  it('claim/ack atómico con dos workers reales: un solo procesamiento', async () => {
    const redisA = redis.duplicate()
    const redisB = redis.duplicate()
    const queueA = new RedisAnalysisQueue(redisA, keys)
    const queueB = new RedisAnalysisQueue(redisB, keys)

    await queue.enqueue(makeJob('w-atomic'))

    const processed: string[] = []
    const makeP = () => makeProcessor(async (job) => {
      // pequeña ventana para forzar solapamiento real
      await new Promise((r) => setTimeout(r, 30))
      processed.push(job.analysisId)
    })

    const workerA = new QueueWorker({ queue: queueA, processor: makeP(), logger: fakeLogger(), config: { pollIntervalMs: 5, reapIntervalMs: 60_000 } })
    const workerB = new QueueWorker({ queue: queueB, processor: makeP(), logger: fakeLogger(), config: { pollIntervalMs: 5, reapIntervalMs: 60_000 } })

    workerA.start()
    workerB.start()

    await vi.waitFor(() => expect(processed.length).toBe(1), { timeout: 3000 })
    // dar un margen para detectar duplicados accidentales
    await new Promise((r) => setTimeout(r, 150))

    await workerA.stop()
    await workerB.stop()
    await redisA.quit()
    await redisB.quit()

    expect(processed).toEqual(['w-atomic'])
    expect(await queue.getLength()).toBe(0)
    expect(await queue.getProcessingLength()).toBe(0)
    expect(await queue.getDeadLength()).toBe(0)
  })

  it('reintento transitorio real: reencola y luego ackea; no duplica', async () => {
    await queue.enqueue(makeJob('w-retry'))
    let calls = 0
    const processor = makeProcessor(async () => {
      calls += 1
      if (calls === 1) throw new TransientJobError('falla transitoria')
    })

    const worker = new QueueWorker({ queue, processor, logger: fakeLogger(), config: { pollIntervalMs: 5, reapIntervalMs: 60_000, maxAttempts: 3 } })
    worker.start()

    await vi.waitFor(() => expect(calls).toBe(2), { timeout: 3000 })
    await vi.waitFor(async () => expect(await queue.getProcessingLength()).toBe(0), { timeout: 3000 })
    await worker.stop()

    expect(await queue.getLength()).toBe(0)
    expect(await queue.getDeadLength()).toBe(0)
    expect(processor.failTerminal).not.toHaveBeenCalled()
  })

  it('DLQ real: fallo transitorio agota intentos, va a DLQ y llama failTerminal', async () => {
    await queue.enqueue(makeJob('w-dlq'))
    const processor = makeProcessor(async () => {
      throw new TransientJobError('siempre falla')
    })

    const worker = new QueueWorker({ queue, processor, logger: fakeLogger(), config: { pollIntervalMs: 5, reapIntervalMs: 60_000, maxAttempts: 2 } })
    worker.start()

    await vi.waitFor(async () => expect(await queue.getDeadLength()).toBe(1), { timeout: 3000 })
    await worker.stop()

    expect(processor.process).toHaveBeenCalledTimes(2) // intento inicial + 1 reintento
    expect(processor.failTerminal).toHaveBeenCalledTimes(1)
    expect(await queue.getLength()).toBe(0)
    expect(await queue.getProcessingLength()).toBe(0)
  })

  it('error de negocio inesperado (no transitorio): va a DLQ y llama failTerminal (reembolso terminal)', async () => {
    await queue.enqueue(makeJob('w-biz'))
    const processor = makeProcessor(async () => {
      throw new Error('bug inesperado del worker')
    })

    const worker = new QueueWorker({ queue, processor, logger: fakeLogger(), config: { pollIntervalMs: 5, reapIntervalMs: 60_000, maxAttempts: 3 } })
    worker.start()

    await vi.waitFor(async () => expect(await queue.getDeadLength()).toBe(1), { timeout: 3000 })
    await worker.stop()

    // No se reintenta: bug determinista. failTerminal cierra/reembolsa.
    expect(processor.process).toHaveBeenCalledTimes(1)
    expect(processor.failTerminal).toHaveBeenCalledTimes(1)
    expect(await queue.getLength()).toBe(0)
    expect(await queue.getProcessingLength()).toBe(0)
  })

  it('reaper real: job huérfano (worker muerto) se reencola y otro worker lo procesa', async () => {
    await queue.enqueue(makeJob('w-reap'))
    // Simular worker muerto: claim sin ack.
    const claimed = await queue.claim()
    expect(claimed).not.toBeNull()
    // Envejecer el score para que el reaper lo considere stale.
    await redis.zadd(keys.processing, Date.now() - 60_000, claimed!.raw)

    // Reaper corre en un worker nuevo.
    const processed: string[] = []
    const processor = makeProcessor(async (job) => { processed.push(job.analysisId) })
    const worker = new QueueWorker({ queue, processor, logger: fakeLogger(), config: { pollIntervalMs: 5, reapIntervalMs: 20, staleMs: 30_000, maxAttempts: 3 } })
    worker.start()

    await vi.waitFor(() => expect(processed).toEqual(['w-reap']), { timeout: 3000 })
    await worker.stop()

    expect(await queue.getProcessingLength()).toBe(0)
    expect(await queue.getDeadLength()).toBe(0)
  })

  it('SIGTERM/graceful shutdown: stop() durante job activo espera el in-flight y hace ack (sin job huérfano)', async () => {
    await queue.enqueue(makeJob('w-sigterm'))

    let releaseJob!: () => void
    const jobDone = new Promise<void>((resolve) => { releaseJob = resolve })
    let started = false
    const processor = makeProcessor(async () => {
      started = true
      await jobDone
    })

    // staleMs alto para que el reaper no interfiera; heartbeat igual funciona.
    const worker = new QueueWorker({ queue, processor, logger: fakeLogger(), config: { pollIntervalMs: 5, reapIntervalMs: 60_000, staleMs: 60_000 } })
    worker.start()

    await vi.waitFor(() => expect(started).toBe(true), { timeout: 3000 })
    // El job está in-flight (claimed, en processing).
    expect(await queue.getProcessingLength()).toBe(1)
    expect(worker.currentJobId).not.toBeNull()

    // Simula SIGTERM -> worker.stop() (mismo camino que src/worker.ts).
    const stopped = worker.stop()
    // No debe resolver mientras el job siga corriendo.
    const race = await Promise.race([
      stopped.then(() => 'stopped'),
      new Promise((r) => setTimeout(() => r('pending'), 100)),
    ])
    expect(race).toBe('pending')
    expect(worker.isRunning).toBe(false) // ya no acepta jobs nuevos

    // Liberar el job: el worker debe hacer ack y luego salir limpio.
    releaseJob()
    await stopped

    expect(processor.process).toHaveBeenCalledTimes(1)
    expect(await queue.getProcessingLength()).toBe(0)
    expect(await queue.getLength()).toBe(0)
    expect(await queue.getDeadLength()).toBe(0)
  })

  it('idempotencia end-to-end: re-encolar mismo analysisId no duplica procesamiento', async () => {
    await queue.enqueue(makeJob('w-idem'))
    await queue.enqueue(makeJob('w-idem')) // duplicado ignorado por dedupe

    const processed: string[] = []
    const processor = makeProcessor(async (job) => { processed.push(job.analysisId) })
    const worker = new QueueWorker({ queue, processor, logger: fakeLogger(), config: { pollIntervalMs: 5, reapIntervalMs: 60_000 } })
    worker.start()

    await vi.waitFor(() => expect(processed.length).toBe(1), { timeout: 3000 })
    await new Promise((r) => setTimeout(r, 150))
    await worker.stop()

    expect(processed).toEqual(['w-idem'])
    expect(await queue.getLength()).toBe(0)
    expect(await queue.getDeadLength()).toBe(0)
  })
})
