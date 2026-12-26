import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Logger } from 'pino'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AnalysisJobProcessor, TransientJobError } from './analysis-job.processor.js'
import type { AnalysisRepository } from '../domain/ports/analysis.repository.port.js'
import type { PipelineService } from '../domain/pipeline.service.js'
import type { QueueJob } from '../domain/ports/queue.port.js'

vi.mock('../security/safe-fetch.js', () => ({
  fetchFileFromSupabase: vi.fn(async () => Buffer.from('encrypted-bytes')),
}))

vi.mock('../security/key-wrap.js', () => ({
  unwrapDataKey: vi.fn((key: string) => key),
}))

function fakeLogger(): Logger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn(() => fakeLogger()),
  } as unknown as Logger
}

function makeJob(overrides: Partial<QueueJob> = {}): QueueJob {
  return {
    userId: 'user-1',
    fileName: 'cartola.csv',
    filePath: 'https://supabase.co/storage/analysis-files/x.enc',
    fileType: 'text/csv',
    companyId: null,
    analysisId: 'analysis-1',
    ...overrides,
  }
}

function makeSupabase(opts: {
  analysisRow?: Record<string, unknown> | null
  loadError?: { code?: string; message: string } | null
  refundResult?: { data: unknown; error: unknown }
}) {
  const refundResult = opts.refundResult ?? { data: true, error: null }
  const rpc = vi.fn(async () => refundResult)
  const updateEq = vi.fn(async () => ({ error: null }))
  const update = vi.fn(() => ({ eq: updateEq }))
  const from = vi.fn(() => ({
    select: vi.fn(() => ({
      eq: vi.fn(() => ({
        single: vi.fn(async () => ({
          data: opts.analysisRow === undefined ? {
            user_id: 'user-1',
            plan: 'basico',
            status: 'queued',
            file_type: 'text/csv',
            file_name: 'cartola.csv',
            storage_path: 'user-1/file.enc',
            storage_driver: 'supabase',
            encryption_key_iv: null,
            encryption_key_base64: null,
          } : opts.analysisRow,
          error: opts.loadError ?? null,
        })),
      })),
    })),
    update,
  }))
  const storageRemove = vi.fn(async () => ({ error: null }))
  const storage = { from: vi.fn(() => ({ remove: storageRemove })) }
  return { client: { from, rpc, storage } as unknown as SupabaseClient, rpc, from, updateEq, storageRemove }
}

function makeRepo(): AnalysisRepository {
  return {
    updateStatus: vi.fn(async () => {}),
    storeResults: vi.fn(async () => {}),
    insertAnomalies: vi.fn(async () => {}),
    deleteAnomaliesByAnalysis: vi.fn(async () => {}),
    markError: vi.fn(async () => {}),
  } as unknown as AnalysisRepository
}

describe('AnalysisJobProcessor', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('fallo terminal de negocio: marca error, reembolsa crédito y limpia storage (no reintenta)', async () => {
    const { client, rpc, storageRemove } = makeSupabase({ refundResult: { data: true, error: null } })
    const analysisRepo = makeRepo()
    const pipeline = {
      run: vi.fn(async () => ({ success: false, error: 'archivo no procesable' })),
    } as unknown as PipelineService
    const logger = fakeLogger()
    const processor = new AnalysisJobProcessor({ pipeline, analysisRepo, supabase: client, logger })

    // No lanza: el fallo de negocio es terminal (ack). El reembolso es obligatorio.
    await expect(processor.process(makeJob())).resolves.toBeUndefined()

    expect(analysisRepo.markError).toHaveBeenCalledWith('analysis-1', 'user-1')
    expect(rpc).toHaveBeenCalledWith('refund_analysis_credit', { p_analysis_id: 'analysis-1' })
    // Storage se limpia solo en outcome terminal.
    expect(storageRemove).toHaveBeenCalledWith(['user-1/file.enc'])
  })

  it('fallo terminal de negocio: si el reembolso falla se loguea pero no se relanza (outcome ya terminal)', async () => {
    const { client, rpc } = makeSupabase({ refundResult: { data: null, error: { message: 'rpc down' } } })
    const analysisRepo = makeRepo()
    const pipeline = {
      run: vi.fn(async () => ({ success: false, error: 'bad file' })),
    } as unknown as PipelineService
    const logger = fakeLogger()
    const processor = new AnalysisJobProcessor({ pipeline, analysisRepo, supabase: client, logger })

    await expect(processor.process(makeJob())).resolves.toBeUndefined()
    expect(analysisRepo.markError).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(logger.error).toHaveBeenCalled()
  })

  it('fallo transitorio (pipeline lanza): propaga TransientJobError y NO reembolsa ni limpia storage', async () => {
    const { client, rpc, storageRemove } = makeSupabase({})
    const analysisRepo = makeRepo()
    const pipeline = {
      run: vi.fn(async () => { throw new Error('groq timeout') }),
    } as unknown as PipelineService
    const processor = new AnalysisJobProcessor({
      pipeline,
      analysisRepo,
      supabase: client,
      logger: fakeLogger(),
    })

    await expect(processor.process(makeJob())).rejects.toBeInstanceOf(TransientJobError)
    expect(analysisRepo.markError).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
    expect(storageRemove).not.toHaveBeenCalled()
  })

  it('failTerminal cierra análisis y reembolsa (best-effort, sin lanzar)', async () => {
    const { client, rpc } = makeSupabase({ refundResult: { data: true, error: null } })
    const analysisRepo = makeRepo()
    const pipeline = { run: vi.fn() } as unknown as PipelineService
    const processor = new AnalysisJobProcessor({
      pipeline,
      analysisRepo,
      supabase: client,
      logger: fakeLogger(),
    })

    await expect(processor.failTerminal(makeJob())).resolves.toBeUndefined()
    expect(analysisRepo.markError).toHaveBeenCalledWith('analysis-1', 'user-1')
    expect(rpc).toHaveBeenCalledWith('refund_analysis_credit', { p_analysis_id: 'analysis-1' })
  })

  it('registro inexistente (PGRST116): descarta sin reembolso ni reintento', async () => {
    const { client, rpc } = makeSupabase({ analysisRow: null, loadError: { code: 'PGRST116', message: 'not found' } })
    const analysisRepo = makeRepo()
    const pipeline = { run: vi.fn() } as unknown as PipelineService
    const processor = new AnalysisJobProcessor({
      pipeline,
      analysisRepo,
      supabase: client,
      logger: fakeLogger(),
    })

    await expect(processor.process(makeJob())).resolves.toBeUndefined()
    expect(pipeline.run).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
  })
})
