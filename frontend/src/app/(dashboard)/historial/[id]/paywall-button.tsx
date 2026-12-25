'use client'

import { useId, useState } from 'react'
import { AlertCircle, Loader2, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatCLP } from '@/lib/utils'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'
import { createUnlockPayment } from '@/infrastructure/http/payment-api'
import { isTrustedPaymentUrl } from '@/lib/payment-url'

interface Props {
  analysisId: string
  /** Monto total recuperable del análisis. El backend calcula el 20%. */
  recoverableAmount: number
  fileName?: string
}

export default function PaywallButton({ analysisId, recoverableAmount, fileName }: Props) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const errorId = `paywall-error-${uid}`
  const chargeAmount = Math.round(recoverableAmount * 0.2)

  const handlePay = async () => {
    if (loading) return
    setLoading(true)
    setError(null)
    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()

      if (!user || !user.email) {
        const message =
          'Tu sesión expiró o no tiene un correo asociado. Vuelve a iniciar sesión para continuar con el desbloqueo; no se realizó ningún cargo.'
        setError(message)
        toast.error('Debes iniciar sesión')
        return
      }

      const result = await createUnlockPayment({
        userId: user.id,
        userEmail: user.email,
        userName: user.user_metadata?.full_name ?? null,
        analysisId,
        analysisFileName: fileName ?? 'reporte',
        recoverableAmount,
        appUrl: window.location.origin,
      })

      if (isTrustedPaymentUrl(result.init_point)) {
        window.location.href = result.init_point
        return
      }
      if (result.init_point) {
        setError(
          'Recibimos un enlace de pago que no pudimos validar como seguro. No se realizó ningún cargo. Vuelve a intentarlo en unos momentos.'
        )
        toast.error('No se pudo obtener un link de pago válido')
        return
      }

      // El backend responde { unlocked: true } cuando no hay monto a cobrar.
      if ('unlocked' in result && result.unlocked) {
        toast.success('Reporte desbloqueado')
        window.location.reload()
        return
      }

      setError(
        'No recibimos el enlace de pago de MercadoPago. No se hizo ningún cargo. Revisa tu conexión y haz clic en «Reintentar pago».'
      )
      toast.error('No se pudo obtener el link de pago')
    } catch {
      setError(
        'Error de conexión al crear el pago. No se hizo ningún cargo. Verifica tu conexión a internet y haz clic en «Reintentar pago».'
      )
      toast.error('Error de conexión')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="w-full space-y-2.5">
      <Button
        onClick={() => void handlePay()}
        disabled={loading || chargeAmount <= 0}
        variant="default"
        size="lg"
        aria-busy={loading}
        aria-describedby={error ? errorId : undefined}
        className="w-full"
      >
        {loading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Redirigiendo a MercadoPago…
          </>
        ) : (
          <>Pagar {formatCLP(chargeAmount)} con MercadoPago</>
        )}
      </Button>

      <div role="status" aria-live="polite" className="empty:hidden">
        {loading ? (
          <p className="text-xs text-muted-foreground">
            Estamos creando tu preferencia de pago único y te redirigimos de forma segura. Si no avanza en unos segundos, puedes reintentar.
          </p>
        ) : null}
      </div>

      {error && !loading ? (
        <div
          id={errorId}
          role="alert"
          className="rounded-xl border border-danger-200 bg-danger-50 p-3.5 text-left text-xs text-danger-700 dark:border-danger-500/25 dark:bg-danger-500/10 dark:text-danger-500"
        >
          <p className="flex items-start gap-2 font-semibold">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            No pudimos iniciar el pago
          </p>
          <p className="mt-1 leading-relaxed">{error}</p>
          <button
            type="button"
            onClick={() => void handlePay()}
            className="mt-2.5 inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-danger-200 bg-card px-3 font-semibold text-danger-700 transition-colors hover:bg-danger-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger-600 dark:border-danger-500/30 dark:text-danger-500 dark:hover:bg-danger-500/15"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reintentar pago
          </button>
        </div>
      ) : null}
    </div>
  )
}
