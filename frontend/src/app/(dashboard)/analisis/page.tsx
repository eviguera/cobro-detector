'use client'

import { useState, useCallback, useEffect, useRef, Suspense } from 'react'
import {
  Upload,
  FileText,
  AlertCircle,
  CheckCircle2,
  Loader2,
  ArrowRight,
  X,
  Circle,
  ShieldCheck,
  Sparkles,
  RotateCcw,
  CreditCard,
  ShieldAlert,
  ScanLine,
  Building2,
  Clock3,
  Lock,
  Eye,
} from 'lucide-react'
import { useRouter, useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import { formatCLP } from '@/lib/utils'
import Link from 'next/link'

import { SecurityBadge } from '@/components/security-badge'
import BankDownloadGuide from '@/components/analysis/bank-download-guide'
import { DemoAnalysisView } from '@/components/analysis/demo-analysis-view'
import { Card } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { createClient } from '@/lib/supabase/client'
import { submitAnalysis, NoCreditsError, AnalysisFailedError } from '@/application/submit-analysis'
import { buildAnalysisInsights } from '@/lib/analysis-insights'
import { trackEvent } from '@/lib/product-events'
import { capturePostHogEvent } from '@/lib/posthog'
import { statementFormatFromFile } from '@/domain/funnel-events'
import {
  ACCEPTED_FILE_TYPES_ATTRIBUTE,
  UPLOAD_FORMATS_HELP,
  validateUploadFile,
} from '@/lib/validation/upload-file'
import { copyForAnalysisError, isAbortError, toFacingAnalysisError, type AnalysisErrorCode } from '@/lib/errors/analysis-errors'
import {
  ANALYSIS_MACRO_STEPS,
  getMacroStepState,
  getStageMessage,
  stageToMacroIndex,
  type AnalysisProgressStage,
} from '@/domain/analysis-progress'
import type { AnalysisRunResponse } from '@/domain'

type Step = 'upload' | 'analyzing' | 'done'

interface AnalysisResult extends AnalysisRunResponse {
  awaitingPayment?: boolean
  paymentAmount?: number
  message?: string
}

interface AnalysisFailure {
  kind: 'timeout' | 'error'
  title: string
  message: string
  guidance: string
  code?: AnalysisErrorCode
  analysisId?: string
}

const FILE_CONTENT_ERROR_CODES: ReadonlySet<AnalysisErrorCode> = new Set<AnalysisErrorCode>([
  'unreadable_file',
  'unsupported_file',
  'file_too_large',
])

export function failurePrimaryAction(
  isTimeout: boolean,
  isContentError: boolean,
  analysisId: string | undefined,
  hasFile: boolean
): 'history' | 'retry' | 'choose' {
  if (isTimeout && analysisId) return 'history'
  if (hasFile && !isContentError) return 'retry'
  return 'choose'
}

function guidanceForFailureCode(code: AnalysisErrorCode): string {
  if (FILE_CONTENT_ERROR_CODES.has(code)) {
    return 'Para reintentar con otra cartola, descarga el estado de cuenta original desde tu banco en PDF, CSV o .xlsx. También puedes volver a intentar con el archivo seleccionado abajo.'
  }
  if (code === 'rate_limited') {
    return 'El servicio recibió varios intentos seguidos. Espera un minuto antes de reintentar con este mismo archivo.'
  }
  return 'Puedes intentar de nuevo con este archivo sin volver a seleccionarlo o revisar su estado en el historial.'
}

const BANKS = [
  'Santander',
  'BCI',
  'Banco de Chile',
  'BancoEstado',
  'Itaú',
  'Scotiabank',
  'Security',
  'Falabella',
  'Ripley',
]

function AnalisisPageContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const planFromUrl = searchParams?.get('plan') ?? null
  const [step, setStep] = useState<Step>('upload')
  const [file, setFile] = useState<File | null>(null)
  const [dragging, setDragging] = useState(false)
  const [progressStage, setProgressStage] = useState<AnalysisProgressStage>('uploading')
  const [result, setResult] = useState<AnalysisResult | null>(null)
  const [failure, setFailure] = useState<AnalysisFailure | null>(null)
  const [loading, setLoading] = useState(false)
  const [creditsLeft, setCreditsLeft] = useState<number | null>(null)
  const [fileError, setFileError] = useState('')
  const [fileErrorGuidance, setFileErrorGuidance] = useState('')
  const [demoMode, setDemoMode] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const cancelledRef = useRef(false)

  const isPlatino = planFromUrl === 'platino'
  const hasNoCredits = creditsLeft === 0 && !isPlatino

  useEffect(() => {
    let cancelled = false
    const supabase = createClient()
    supabase
      .from('credits')
      .select('total, used')
      .single()
      .then(({ data, error }) => {
        if (cancelled) return
        if (error && error.code !== 'PGRST116') {
          setCreditsLeft(null)
          return
        }
        setCreditsLeft(data ? Math.max(0, (data.total ?? 0) - (data.used ?? 0)) : 0)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (step !== 'analyzing') return
    setElapsed(0)
    const timer = setInterval(() => setElapsed((seconds) => seconds + 1), 1000)
    return () => clearInterval(timer)
  }, [step])

  useEffect(() => () => abortRef.current?.abort(), [])

  const clearFileSelection = useCallback(() => {
    setFile(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }, [])

  const rejectFile = useCallback(
    (message: string, guidance: string) => {
      clearFileSelection()
      setFileError(message)
      setFileErrorGuidance(guidance)
    },
    [clearFileSelection]
  )

  const clearFileError = useCallback(() => {
    setFileError('')
    setFileErrorGuidance('')
  }, [])

  const handleFile = useCallback(
    async (f: File) => {
      // 1. Validación pura (formato, tamaño, extensión/MIME) antes de tocar
      //    Storage, `analyses` o `/v1/analyze`.
      const validation = validateUploadFile({ name: f.name, size: f.size, type: f.type })
      if (!validation.ok) {
        rejectFile(validation.message, validation.guidance)
        return
      }

      // 2. El contenido real debe coincidir con la extensión.
      let valid = false
      try {
        valid = await validateFileMagicBytes(f)
      } catch {
        rejectFile(
          'No pudimos leer el archivo seleccionado.',
          'Vuelve a descargar la cartola original desde tu banco y súbela de nuevo.'
        )
        return
      }
      if (!valid) {
        rejectFile(
          'El contenido del archivo no coincide con su extensión.',
          'Vuelve a descargar la cartola original desde tu banco. Aceptamos PDF (.pdf), CSV (.csv) o Excel (.xlsx).'
        )
        return
      }

      clearFileError()
      setFile(f)
    },
    [rejectFile, clearFileError]
  )

  async function validateFileMagicBytes(file: File): Promise<boolean> {
    const slice = file.slice(0, 16)
    let bytes: Uint8Array
    if (typeof slice.arrayBuffer === 'function') {
      bytes = new Uint8Array(await slice.arrayBuffer())
    } else {
      // Fallback para navegadores/entornos sin Blob.arrayBuffer.
      const header = await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () =>
          resolve(reader.result instanceof ArrayBuffer ? reader.result : new ArrayBuffer(0))
        reader.onerror = () => reject(reader.error ?? new Error('No se pudo leer el archivo'))
        reader.readAsArrayBuffer(slice)
      })
      bytes = new Uint8Array(header)
    }

    if (file.name.toLowerCase().endsWith('.pdf')) {
      return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46
    }

    if (file.name.toLowerCase().endsWith('.xlsx')) {
      return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
    }

    if (file.name.toLowerCase().endsWith('.csv')) {
      for (let i = 0; i < Math.min(bytes.length, 16); i++) {
        const b = bytes[i]
        if (b !== 0x0a && b !== 0x0d && b !== 0x09 && (b < 0x20 || b > 0x7e)) {
          return false
        }
      }
      return true
    }

    return false
  }

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      setDragging(false)
      const f = e.dataTransfer.files[0]
      if (f) handleFile(f)
    },
    [handleFile]
  )

  const runAnalysis = async () => {
    if (!file || loading) return

    // Revalidación justo antes de invocar `submitAnalysis`: si el archivo
    // cambió o quedó un estado inválido, se corta antes de subir bytes a
    // Storage, insertar en `analyses`, llamar a `/v1/analyze` o consumir créditos.
    const validation = validateUploadFile({ name: file.name, size: file.size, type: file.type })
    if (!validation.ok) {
      rejectFile(validation.message, validation.guidance)
      return
    }

    if (hasNoCredits) {
      toast.error('No tienes créditos disponibles. Elige un plan para continuar.')
      router.push('/precios?motivo=sin-creditos')
      return
    }

    cancelledRef.current = false
    setLoading(true)
    setFailure(null)
    setResult(null)
    setStep('analyzing')
    setProgressStage('uploading')
    setElapsed(0)

    const controller = new AbortController()
    abortRef.current = controller
    const format = statementFormatFromFile(file)
    const plan = isPlatino ? 'platino' : 'credits'

    // Guardia de seguridad por si POST /v1/analyze queda colgado. El timeout
    // normal de espera de resultado es el de polling (110s en analysis-api),
    // que devuelve mensaje y código 'timeout' específicos.
    const timeout = setTimeout(() => controller.abort(), 150_000)

    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()

      if (!user) {
        toast.error('Tu sesión expiró. Vuelve a iniciar sesión.')
        setStep('upload')
        router.push('/login')
        return
      }

      const analysisResult = await submitAnalysis({
        file,
        userId: user.id,
        isPlatino,
        signal: controller.signal,
        // `upload`: archivo cifrado subido + fila de análisis creada.
        onUploaded: (analysisId) => {
          void trackEvent('upload', { analysis_id: analysisId, format, plan })
        },
        // `analysis_started`: el job fue aceptado y encolado por analysis-svc.
        onQueued: (analysisId) => {
          void trackEvent('analysis_started', { analysis_id: analysisId, format, plan })
        },
        // Etapas reales: solo cambian por hitos reales del flujo y status del polling.
        onStageChange: (nextStage) => {
          if (!cancelledRef.current) setProgressStage(nextStage)
        },
      })

      if (cancelledRef.current) return

      const awaitingPayment =
        Boolean(analysisResult.awaitingPayment) ||
        (isPlatino &&
          (analysisResult.recoverableAmount ?? 0) > 0 &&
          (analysisResult.anomaliesCount ?? 0) > 0)

      const resultData: AnalysisResult = {
        ...analysisResult,
        awaitingPayment,
        paymentAmount: awaitingPayment
          ? Math.round((analysisResult.recoverableAmount ?? 0) * 0.2)
          : undefined,
      }

      setFailure(null)
      setResult(resultData)
      setStep('done')
      // Refrescar el layout del servidor para que el saldo de créditos y el
      // historial reflejen el análisis recién ejecutado.
      router.refresh()
      // `analysis_completed` NO se emite desde el browser: el estado terminal
      // lo confirma el worker de analysis-svc (ver funnel-events-baseline.md).
      toast.success(
        awaitingPayment
          ? 'Análisis listo. Revisa el reporte para desbloquearlo.'
          : 'Análisis completado exitosamente'
      )
    } catch (err: unknown) {
      if (cancelledRef.current) return

      if (err instanceof NoCreditsError) {
        toast.error('No tienes créditos disponibles. No se inició el análisis; elige un plan para continuar.')
        setFailure(null)
        setResult(null)
        setStep('upload')
        router.push('/precios?motivo=sin-creditos')
        return
      }

      if (err instanceof AnalysisFailedError) {
        const timedOut =
          err.code === 'timeout' ||
          (err.code === undefined && /abort|tardando más|tardó demasiado/i.test(err.message))
        setResult(null)
        if (timedOut) {
          setFailure({
            kind: 'timeout',
            title: 'Tu análisis sigue en proceso',
            message:
              'La revisión está tardando más de lo esperado y todavía no recibimos la confirmación final del servidor.',
            guidance:
              'Puedes seguir el estado en el historial (se actualiza solo al terminar) o reintentar con este archivo sin volver a seleccionarlo.',
            code: 'timeout',
            analysisId: err.analysisId,
          })
          setStep('done')
          return
        }

        const code = err.code ?? toFacingAnalysisError(err).code
        const title =
          code === 'unknown' ? 'No pudimos completar el análisis' : copyForAnalysisError(code).title
        setFailure({
          kind: 'error',
          title,
          message: err.message,
          guidance: guidanceForFailureCode(code),
          code,
          analysisId: err.analysisId,
        })
        setStep('done')
        // El error se anuncia una sola vez en el contenedor inline role="alert".
        return
      }

      if (isAbortError(err)) {
        setResult(null)
        setFailure({
          kind: 'timeout',
          title: 'Tu análisis sigue en proceso',
          message: 'La espera superó el tiempo máximo y se interrumpió la conexión en este navegador.',
          guidance: 'Revisa el estado actualizado en el historial o vuelve a intentarlo con este archivo.',
          code: 'timeout',
        })
        setStep('done')
        return
      }

      // Fallo durante subida/registro (antes de encolar): se muestra inline con
      // role="alert" en la vista de subida y CONSERVA el archivo seleccionado en
      // memoria para reintentar sin tener que buscarlo otra vez.
      const facing = toFacingAnalysisError(err)
      setFileError(facing.message)
      setFileErrorGuidance(
        'Revisa tu conexión y haz clic en «Analizar ahora» para reintentar sin volver a elegir el archivo.'
      )
      setFailure(null)
      setResult(null)
      setStep('upload')
    } finally {
      clearTimeout(timeout)
      abortRef.current = null
      setLoading(false)
    }
  }

  const cancelAnalysis = useCallback(() => {
    cancelledRef.current = true
    abortRef.current?.abort()
    setStep('upload')
    setProgressStage('uploading')
    setLoading(false)
    toast('Dejamos de esperar en esta pantalla. Si el análisis ya estaba en el servidor, puede completarse y aparecer en tu historial.')
  }, [])

  const resetForm = useCallback(() => {
    setStep('upload')
    setFile(null)
    setResult(null)
    setFailure(null)
    setProgressStage('uploading')
    setElapsed(0)
    setLoading(false)
    setFileError('')
    setFileErrorGuidance('')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }, [])

  const openDemo = useCallback(() => {
    // Señal opcional solo en PostHog: el demo NO escribe en `public.events`
    // (ni `upload`, ni `analysis_started`, ni `report_viewed`).
    try {
      capturePostHogEvent('demo_analysis_viewed', { is_demo: true })
    } catch {
      // Analytics es best-effort.
    }
    setDemoMode(true)
  }, [])

  const closeDemo = useCallback(() => {
    setDemoMode(false)
  }, [])

  if (demoMode) {
    return <DemoAnalysisView onUploadOwnStatement={closeDemo} />
  }

  if (step === 'upload') {
    return (
      <div className="animate-fade-in space-y-6">
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <ScanLine className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <p className="eyebrow-accent">Nuevo análisis</p>
              <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-[1.9rem]">
                Auditar una cartola
              </h1>
            </div>
          </div>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
            Sube tu estado de cuenta bancario. Revisamos comisiones, cuotas y cargos repetidos
            uno por uno, con evidencia para reclamar.
          </p>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {isPlatino ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-warning-200 bg-warning-50 px-3 py-1 text-xs font-medium text-warning-700 dark:border-warning-500/25 dark:bg-warning-500/10 dark:text-warning-500">
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                  Plan Platino · pagas 20% solo si encontramos cobros
                </span>
              ) : creditsLeft !== null ? (
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
                    hasNoCredits
                      ? 'border-danger-200 bg-danger-50 text-danger-700 dark:border-danger-500/25 dark:bg-danger-500/10 dark:text-danger-500'
                      : 'border-border bg-secondary/60 text-foreground'
                  }`}
                >
                  <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                  {hasNoCredits
                    ? 'Sin créditos disponibles'
                    : `${creditsLeft} crédito${creditsLeft !== 1 ? 's' : ''} disponible${creditsLeft !== 1 ? 's' : ''}`}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              onClick={openDemo}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-semibold text-foreground shadow-sm transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <Eye className="h-4 w-4" aria-hidden="true" />
              Ver análisis de ejemplo
            </button>
          </div>
        </div>

        {hasNoCredits ? (
          <div className="rounded-2xl border border-warning-200 bg-warning-50 p-4 dark:border-warning-500/25 dark:bg-warning-500/10">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-warning-600 dark:text-warning-500" aria-hidden="true" />
              <div className="flex-1">
                <p className="text-sm font-semibold text-warning-700 dark:text-warning-500">
                  Necesitas créditos para analizar
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-warning-700 dark:text-warning-500">
                  Cada análisis consume 1 crédito. Compra un plan o usa el Plan Platino.
                </p>
              </div>
              <Link
                href="/precios"
                className="shrink-0 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                Ver planes
              </Link>
            </div>
          </div>
        ) : null}

        <BankDownloadGuide />

        <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
          <div>
            <div
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              className={`relative block rounded-2xl border-2 border-dashed p-8 text-center transition-all duration-300 focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 sm:p-12 ${
                fileError
                  ? 'border-danger-200 bg-danger-50/30 dark:border-danger-500/25 dark:bg-danger-500/5'
                  : file
                    ? 'border-success-500 bg-success-50/40 dark:bg-success-500/5'
                    : dragging
                      ? 'border-primary bg-accent/60'
                      : 'border-border bg-card hover:border-primary/40 hover:bg-secondary/30'
              }`}
            >
              <label htmlFor="analysis-file" className="sr-only">
                Archivo de cartola bancaria (PDF, CSV o Excel)
              </label>
              <input
                id="analysis-file"
                ref={fileInputRef}
                type="file"
                className="sr-only"
                accept={ACCEPTED_FILE_TYPES_ATTRIBUTE}
                onChange={(e) => {
                  const selected = e.target.files?.[0]
                  if (selected) void handleFile(selected)
                }}
                aria-describedby={
                  fileError ? 'analysis-file-help analysis-file-error' : 'analysis-file-help'
                }
                aria-invalid={fileError ? true : undefined}
              />

              {file ? (
                <div className="animate-fade-in-scale">
                  <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-success-50 text-success-600 shadow-inner dark:bg-success-500/10 dark:text-success-500">
                    <CheckCircle2 className="h-8 w-8" aria-hidden="true" />
                  </div>
                  <p className="font-display text-base font-semibold text-foreground">{file.name}</p>
                  <p className="num mt-1 text-sm text-muted-foreground">{(file.size / 1024).toFixed(0)} KB</p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        clearFileSelection()
                        clearFileError()
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                      Quitar archivo
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center">
                  <div
                    className={`mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl transition-all duration-300 ${
                      dragging ? 'scale-110 bg-primary/10 text-primary' : 'bg-secondary/60 text-muted-foreground'
                    }`}
                  >
                    <Upload className="h-7 w-7" aria-hidden="true" />
                  </div>
                  <p className="font-display text-base font-semibold text-foreground">
                    Arrastra tu cartola aquí
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">o selecciona un archivo desde tu dispositivo</p>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      fileInputRef.current?.click()
                    }}
                    className="mt-4 inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-semibold text-foreground shadow-sm transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  >
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    Seleccionar archivo
                  </button>
                </div>
              )}
            </div>

            <p id="analysis-file-help" className="num mt-2 text-xs text-muted-foreground">
              {file ? `Archivo listo para analizar · ${UPLOAD_FORMATS_HELP}` : UPLOAD_FORMATS_HELP}
            </p>

            {fileError ? (
              <div
                id="analysis-file-error"
                role="alert"
                className="mt-3 flex items-start gap-2.5 rounded-xl border border-danger-200 bg-danger-50 px-4 py-3 dark:border-danger-500/25 dark:bg-danger-500/10"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger-600 dark:text-danger-500" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium text-danger-700 dark:text-danger-500">{fileError}</p>
                  {fileErrorGuidance ? (
                    <p className="mt-0.5 text-[12px] leading-relaxed text-danger-700 dark:text-danger-500">
                      {fileErrorGuidance}
                    </p>
                  ) : null}
                  <p className="mt-1 text-[11px] text-danger-700 dark:text-danger-500">
                    Si el problema sigue, escríbenos a soporte@cobrodetector.cl con el nombre del archivo.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={clearFileError}
                  aria-label="Cerrar aviso"
                  className="rounded p-1 text-danger-600 hover:text-danger-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-danger-500"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : null}

            {file ? (
              hasNoCredits ? (
                <Link
                  href="/precios"
                  className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-semibold text-primary-foreground shadow-sm transition-all hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                  <CreditCard className="h-4 w-4" aria-hidden="true" />
                  Comprar créditos para analizar
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              ) : (
                <button
                  onClick={runAnalysis}
                  disabled={loading}
                  className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-semibold text-primary-foreground shadow-sm transition-all hover:-translate-y-px hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0"
                >
                  {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
                  {isPlatino ? 'Analizar con Plan Platino' : 'Analizar ahora (usa 1 crédito)'}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              )
            ) : null}

            <div className="mt-6 rounded-xl border border-border bg-card p-4">
              <p className="eyebrow">Bancos compatibles</p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {BANKS.map((bank) => (
                  <span
                    key={bank}
                    className="rounded-md border border-border/70 bg-secondary/40 px-2 py-1 text-[11px] font-medium text-muted-foreground"
                  >
                    {bank}
                  </span>
                ))}
              </div>
              <a
                href="/cartola-ejemplo.csv"
                download
                className="mt-4 inline-flex items-center gap-1.5 text-[11px] font-semibold text-primary hover:underline"
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                Descargar cartola de ejemplo
              </a>
            </div>
          </div>

          <aside className="space-y-4">
            <div className="rounded-2xl border border-border bg-card p-5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-success-600 dark:text-success-500" aria-hidden="true" />
                <p className="text-sm font-semibold text-foreground">Privacidad primero</p>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                Tu archivo se cifra antes de salir del navegador y se elimina automáticamente
                al terminar el análisis. No guardamos el contenido original.{' '}
                <Link href="/seguridad" className="font-medium text-primary hover:underline">
                  Ver cómo cuidamos tus datos
                </Link>
              </p>
              <div className="mt-4">
                <SecurityBadge variant="detailed" />
              </div>
            </div>

            <div className="rounded-2xl border border-border bg-secondary/30 p-5">
              <p className="eyebrow">Qué revisamos</p>
              <ul className="mt-3 space-y-2.5">
                {[
                  'Comisiones de crédito repetidas',
                  'Cuotas sin interés mal calculadas',
                  'Cobros duplicados y cargos genéricos',
                  'Consistencia de montos y fechas',
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2 text-[12px] leading-snug text-muted-foreground">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success-600 dark:text-success-500" aria-hidden="true" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex items-start gap-2.5 rounded-xl border border-border/70 px-4 py-3 text-[11px] leading-relaxed text-muted-foreground">
              <Clock3 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              El análisis suele tardar menos de 1 minuto. Puedes salir y volver al historial.
            </div>
          </aside>
        </div>
      </div>
    )
  }

  if (step === 'analyzing') {
    const activeMacroIndex = stageToMacroIndex(progressStage)
    const stageMessage = getStageMessage(progressStage)
    const elapsedLabel =
      elapsed < 60 ? `${elapsed}s` : `${Math.floor(elapsed / 60)}m ${elapsed % 60}s`

    return (
      <div className="animate-fade-in mx-auto max-w-xl pt-6 sm:pt-10">
        <div className="text-center">
          <div className="relative mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-border bg-card shadow-sm sm:h-16 sm:w-16">
            <Loader2 className="h-6 w-6 animate-spin text-primary sm:h-7 sm:w-7" aria-hidden="true" />
          </div>
          <p className="eyebrow-accent">Auditoría en curso</p>
          <h2 className="mt-2 font-display text-2xl font-semibold tracking-tight">
            Estamos revisando tu cartola
          </h2>
          {/* Reloj fuera de aria-live para no anunciar cada segundo a lectores de pantalla */}
          <p className="mt-2 text-xs text-muted-foreground sm:text-sm">
            {elapsed < 90 ? 'Normalmente toma menos de 1 minuto' : 'Está tomando más tiempo de lo habitual, pero sigue en curso'} · {elapsedLabel}
          </p>
        </div>

        <Card className="mt-6 p-5 sm:p-6">
          <Progress
            value={0}
            indeterminate
            label="Progreso del análisis"
            hint={`Etapa ${activeMacroIndex + 1} de ${ANALYSIS_MACRO_STEPS.length}`}
          />

          {/* Único anuncio live: cambia solo cuando cambia una etapa real del flujo */}
          <p
            role="status"
            aria-live="polite"
            className="mt-4 rounded-xl border border-border/60 bg-accent/40 px-3.5 py-2.5 text-xs font-medium leading-relaxed text-accent-foreground sm:text-sm"
          >
            {stageMessage}
          </p>

          <ol aria-label="Etapas del análisis" className="mt-4 space-y-1.5">
            {ANALYSIS_MACRO_STEPS.map((s, index) => {
              const stepState = getMacroStepState(index, activeMacroIndex)
              return (
                <li
                  key={s.id}
                  aria-current={stepState === 'current' ? 'step' : undefined}
                  className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] transition-colors sm:text-sm ${
                    stepState === 'current'
                      ? 'bg-accent font-semibold text-accent-foreground'
                      : stepState === 'completed'
                        ? 'font-medium text-foreground'
                        : 'text-muted-foreground'
                  }`}
                >
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                      stepState === 'completed'
                        ? 'bg-success-50 text-success-600 dark:bg-success-500/10 dark:text-success-500'
                        : stepState === 'current'
                          ? 'bg-primary/10 text-primary'
                          : 'bg-secondary text-muted-foreground'
                    }`}
                  >
                    {stepState === 'completed' ? (
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    ) : stepState === 'current' ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Circle className="h-4 w-4" aria-hidden="true" />
                    )}
                  </span>
                  <span>{s.label}</span>
                  <span className="sr-only">
                    {stepState === 'completed'
                      ? ' (completada)'
                      : stepState === 'current'
                        ? ' (etapa actual)'
                        : ' (pendiente)'}
                  </span>
                  {stepState === 'current' ? (
                    <span className="ml-auto text-2xs font-medium text-primary">En curso</span>
                  ) : null}
                </li>
              )
            })}
          </ol>

          <p className="mt-4 border-t border-border pt-3 text-[11px] leading-relaxed text-muted-foreground">
            Las etapas se actualizan solo cuando ocurren de verdad en el servidor; no mostramos un porcentaje estimado. Si tarda demasiado te avisaremos para que puedas seguir en tu historial sin quedarte esperando aquí.
          </p>
        </Card>

        <button
          type="button"
          onClick={cancelAnalysis}
          className="mx-auto mt-4 flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
          Cancelar análisis
        </button>
      </div>
    )
  }

  if (failure) {
    const isTimeout = failure.kind === 'timeout'
    const isContentError = failure.code ? FILE_CONTENT_ERROR_CODES.has(failure.code) : false
    const primaryAction = failurePrimaryAction(isTimeout, isContentError, failure.analysisId, Boolean(file))
    const alertClasses = isTimeout
      ? 'border-warning-200 bg-warning-50 text-warning-700 dark:border-warning-500/25 dark:bg-warning-500/10 dark:text-warning-500'
      : 'border-danger-200 bg-danger-50 text-danger-700 dark:border-danger-500/25 dark:bg-danger-500/10 dark:text-danger-500'

    return (
      <div className="animate-fade-in mx-auto max-w-lg pt-6 sm:pt-12">
        <div className="text-center">
          <span
            className={`mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border ${
              isTimeout
                ? 'border-warning-200 bg-warning-50 text-warning-700 dark:border-warning-500/25 dark:bg-warning-500/10 dark:text-warning-500'
                : 'border-danger-200 bg-danger-50 text-danger-600 dark:border-danger-500/25 dark:bg-danger-500/10 dark:text-danger-500'
            }`}
          >
            {isTimeout ? (
              <Clock3 className="h-6 w-6" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-6 w-6" aria-hidden="true" />
            )}
          </span>
          <p className="eyebrow mt-3">{isTimeout ? 'Seguimiento disponible' : 'Análisis no completado'}</p>
        </div>

        <div role="alert" className={`mt-4 rounded-2xl border p-5 sm:p-6 ${alertClasses}`}>
          <h2 className="font-display text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
            {failure.title}
          </h2>
          <p className="mt-2 text-sm leading-relaxed">{failure.message}</p>
          <p className="mt-2.5 text-xs font-medium leading-relaxed sm:text-[13px]">{failure.guidance}</p>
          {file ? (
            <p className="mt-3 break-words rounded-lg bg-card/70 px-3 py-1.5 text-xs text-foreground">
              Archivo seleccionado: <strong>{file.name}</strong>
            </p>
          ) : null}
        </div>

        <div className="mt-6 flex flex-col gap-2.5">
          {primaryAction === 'history' ? (
            <button
              type="button"
              onClick={() => router.push(`/historial/${failure.analysisId}`)}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              Seguir en el historial
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : primaryAction === 'retry' ? (
            <button
              type="button"
              onClick={() => void runAnalysis()}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Intentar de nuevo con este archivo
            </button>
          ) : (
            <button
              type="button"
              onClick={resetForm}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Elegir otro archivo
            </button>
          )}

          <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
            {primaryAction !== 'retry' && file ? (
              <button
                type="button"
                onClick={() => void runAnalysis()}
                className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-semibold text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Intentar de nuevo con este archivo
              </button>
            ) : null}
            {primaryAction !== 'choose' ? (
              <button
                type="button"
                onClick={resetForm}
                className="inline-flex h-11 flex-1 items-center justify-center rounded-xl border border-border bg-card px-4 text-sm font-semibold text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Elegir otro archivo
              </button>
            ) : null}
          </div>

          {failure.analysisId && primaryAction !== 'history' ? (
            <button
              type="button"
              onClick={() => router.push(`/historial/${failure.analysisId}`)}
              className="mx-auto inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Ver en historial
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
    )
  }

  if (!result) {
    return (
      <Card role="status" className="mx-auto mt-12 max-w-md p-6 text-center">
        <p className="font-display text-lg font-semibold text-foreground">No hay resultados que mostrar todavía</p>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          Puedes volver a subir tu cartola o revisar tus análisis anteriores en el historial.
        </p>
        <button
          type="button"
          onClick={resetForm}
          className="mt-4 inline-flex h-11 items-center justify-center rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          Volver a subir una cartola
        </button>
      </Card>
    )
  }

  if (result.awaitingPayment) {
    const recoverable = result.recoverableAmount ?? 0
    const pct = Math.round(recoverable * 0.2)
    const awaitInsights = buildAnalysisInsights({
      anomalies: result.anomalies,
      totalTransactions: result.totalTransactions,
      recoverableAmount: result.recoverableAmount,
      bank: result.bank,
      hasAiSummary: Boolean(result.summary),
    })
    const awaitTop = awaitInsights.findings.slice(0, 1)[0]

    return (
      <div className="animate-fade-in mx-auto max-w-lg pt-6 sm:pt-12">
        <div className="text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-warning-200 bg-warning-50 text-warning-600 dark:border-warning-500/25 dark:bg-warning-500/10 dark:text-warning-500">
            <ShieldCheck className="h-6 w-6" aria-hidden="true" />
          </span>
          <p className="eyebrow mt-4">Plan Platino</p>
          <h2 className="mt-2 font-display text-2xl font-semibold tracking-tight">Reporte listo para desbloquear</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Detectamos <strong className="text-foreground">{result.anomaliesCount} hallazgo{result.anomaliesCount !== 1 ? 's' : ''}</strong> con{" "}
            <strong className="text-foreground">{formatCLP(recoverable)}</strong> recuperables.
          </p>
        </div>

        {awaitTop ? (
          <div className="relative mt-6 overflow-hidden rounded-2xl border border-border bg-card p-5">
            <div className="pointer-events-none select-none blur-sm">
              <p className="text-[13px] font-medium text-foreground">{awaitTop.title}</p>
              <p className="num mt-1 text-lg font-semibold text-foreground">{formatCLP(awaitTop.amount)}</p>
            </div>
            <div className="absolute inset-0 flex items-center justify-center bg-background/40">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                Desbloquear para ver
              </span>
            </div>
          </div>
        ) : null}

        <Card className="mt-6 p-6">
          <div className="flex items-baseline justify-between">
            <span className="text-sm font-medium text-muted-foreground">20% de lo recuperado</span>
            <span className="num-display text-3xl font-semibold text-warning-600 dark:text-warning-500">{formatCLP(pct)}</span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            Pagas solo si recuperas. El reporte completo se libera al acreditarse el pago.
          </p>
          <button
            onClick={() => router.push(`/historial/${result.analysisId}`)}
            className="mt-5 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            Desbloquear reporte
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </Card>

        <button
          onClick={resetForm}
          className="mx-auto mt-5 flex items-center justify-center gap-2 py-2.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          Nuevo análisis
        </button>
      </div>
    )
  }

  const hasFindings = (result.anomaliesCount ?? 0) > 0
  const insights = buildAnalysisInsights({
    anomalies: result.anomalies,
    totalTransactions: result.totalTransactions,
    recoverableAmount: result.recoverableAmount,
    bank: result.bank,
    hasAiSummary: Boolean(result.summary),
  })
  const topFindings = insights.findings.slice(0, 3)

  const dupGroup = insights.groups.find((g) => g.type === 'duplicate_commission')
  const instGroup = insights.groups.find((g) => g.type === 'installment_error')
  const unknownGroup = insights.groups.find((g) => g.type === 'unknown_charge' || g.type === 'incorrect_charge' || g.type === 'duplicate_charge')

  const veredictoSummary = hasFindings
    ? `Tu banco te cobró ${formatCLP(insights.recoverable)} en cobros reclamables. Empieza por los ${insights.counts.high || insights.counts.total} de prioridad alta.`
    : 'No encontramos cobros reclamables en esta cartola.'

  return (
    <div className="animate-fade-in mx-auto max-w-3xl space-y-6">
      <div>
        <p className="eyebrow-accent">Análisis completado</p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight">Resultado de tu cartola</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {result.totalTransactions} transacciones revisadas
          {result.bank ? ` · ${result.bank}` : ''}
        </p>
      </div>

      {/* Veredicto */}
      <Card className="p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="eyebrow">Veredicto</p>
            <p className="mt-2 text-sm font-medium leading-relaxed text-foreground">{veredictoSummary}</p>
          </div>
        </div>
        <div className="mt-4">
          <button
            onClick={() => router.push(`/historial/${result.analysisId}`)}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {hasFindings ? 'Ver reporte y descargar carta' : 'Ver detalle del análisis'}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <ul className="mt-4 space-y-1.5 text-[12px] leading-snug text-muted-foreground">
          <li className="flex items-start gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-danger-500" aria-hidden="true" />
            Comisiones duplicadas: {dupGroup ? `${dupGroup.count} por ${formatCLP(dupGroup.amount)}` : 'ninguna detectada'}
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-warning-500" aria-hidden="true" />
            Cuotas: {instGroup ? `${instGroup.count} por ${formatCLP(instGroup.amount)}` : 'sin errores detectados'}
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground" aria-hidden="true" />
            Cargos no reconocidos: {unknownGroup ? `${unknownGroup.count} por ${formatCLP(unknownGroup.amount)}` : 'ninguno detectado'}
          </li>
        </ul>
      </Card>

      <section
        className={`relative overflow-hidden rounded-2xl border p-6 sm:p-7 ${
          hasFindings
            ? 'border-border bg-card'
            : 'border-success-200 bg-success-50/60 dark:border-success-500/25 dark:bg-success-500/5'
        }`}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="eyebrow">{hasFindings ? 'Monto recuperable' : 'Resultado'}</p>
            <p
              className={`num-display mt-2 text-[2.4rem] font-semibold leading-none tracking-tight sm:text-[2.8rem] ${
                hasFindings ? 'text-foreground' : 'text-success-700 dark:text-success-500'
              }`}
            >
              {hasFindings ? formatCLP(result.recoverableAmount ?? 0) : 'Sin cobros injustificados'}
            </p>
            <p className="mt-3 max-w-lg text-[13px] leading-relaxed text-muted-foreground">
              {hasFindings
                ? `Detectamos ${result.anomaliesCount} hallazgo${result.anomaliesCount !== 1 ? 's' : ''}. Revisa el detalle, la evidencia y el plan de reclamo.`
                : 'No encontramos cobros duplicados ni irregularidades en esta cartola.'}
            </p>
          </div>
          <span
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border ${
              hasFindings
                ? 'border-danger-200 bg-card text-danger-600 dark:border-danger-500/25 dark:text-danger-500'
                : 'border-success-200 bg-card text-success-600 dark:border-success-500/25 dark:text-success-500'
            }`}
          >
            {hasFindings ? <AlertCircle className="h-5 w-5" aria-hidden="true" /> : <CheckCircle2 className="h-5 w-5" aria-hidden="true" />}
          </span>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-4 border-t border-border/60 pt-4 sm:grid-cols-3">
          <div>
            <p className="eyebrow">Transacciones</p>
            <p className="num mt-1 text-lg font-semibold">{result.totalTransactions}</p>
          </div>
          <div>
            <p className="eyebrow">Hallazgos</p>
            <p className={`num mt-1 text-lg font-semibold ${hasFindings ? 'text-danger-600 dark:text-danger-500' : ''}`}>{result.anomaliesCount}</p>
          </div>
          <div>
            <p className="eyebrow">Estado</p>
            <p className="mt-1 text-sm font-semibold text-success-600 dark:text-success-500">Completado</p>
          </div>
        </div>
      </section>

      {result.summary ? (
        <Card className="p-5 sm:p-6">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
            <p className="eyebrow">Resumen del análisis</p>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-foreground">{result.summary}</p>
        </Card>
      ) : null}

      {topFindings.length > 0 ? (
        <Card className="p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <p className="eyebrow">Principales hallazgos</p>
            <span className="num text-[11px] text-muted-foreground">{insights.counts.total} en total</span>
          </div>
          <ul className="mt-3 divide-y divide-border/70">
            {topFindings.map((finding) => (
              <li key={`${finding.type}-${finding.title}`} className="flex items-start justify-between gap-4 py-2.5">
                <div className="flex min-w-0 items-start gap-2.5">
                  <span
                    className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                      finding.severity === 'high'
                        ? 'bg-danger-500'
                        : finding.severity === 'medium'
                          ? 'bg-warning-500'
                          : 'bg-muted-foreground'
                    }`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium text-foreground">{finding.title}</p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {finding.type === 'duplicate_commission'
                        ? 'Comisión duplicada'
                        : finding.type === 'duplicate_charge'
                          ? 'Cobro duplicado'
                          : finding.type === 'installment_error'
                            ? 'Error en cuotas'
                            : finding.type === 'incorrect_charge'
                              ? 'Cobro incorrecto'
                              : 'Cargo no reconocido'}
                      {typeof finding.confidence === 'number' ? ` · ${finding.confidence}% confianza` : ''}
                    </p>
                  </div>
                </div>
                <span className="num shrink-0 text-[13px] font-semibold text-foreground">{formatCLP(finding.amount)}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row">
        <button
          onClick={() => router.push(`/historial/${result.analysisId}`)}
          className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-primary text-sm font-semibold text-primary-foreground shadow-sm transition-all hover:-translate-y-px hover:shadow-md"
        >
          <FileText className="h-4 w-4" aria-hidden="true" />
          {hasFindings ? 'Ver reporte y evidencia' : 'Ver detalle del análisis'}
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          onClick={resetForm}
          className="flex h-12 items-center justify-center gap-2 rounded-xl border border-border bg-card px-5 text-sm font-semibold text-foreground transition-colors hover:bg-secondary"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          Nuevo análisis
        </button>
      </div>

      <div className="flex items-start gap-2.5 rounded-xl border border-border/70 px-4 py-3 text-[11px] leading-relaxed text-muted-foreground">
        <Building2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Guarda el reporte. Si el banco no responde en 10 días hábiles, puedes escalar el caso a la CMF.
      </div>
    </div>
  )
}


export default function AnalisisPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[40vh] items-center justify-center">
          <span className="text-sm text-muted-foreground">Cargando…</span>
        </div>
      }
    >
      <AnalisisPageContent />
    </Suspense>
  )
}
