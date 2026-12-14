import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { CheckCircle2, ArrowRight, Clock } from 'lucide-react'
import Link from 'next/link'
import { formatCLP } from '@/lib/utils'
import type { Order } from '@/types/database.types'
import { PaymentSuccessTracker } from '@/components/analytics/payment-success-tracker'

interface Props {
  searchParams: { order?: string; pending?: string }
}

export const metadata: Metadata = { title: 'Pago exitoso' }

export default async function PagoExitosoPage({ searchParams }: Props) {
  const isPending = searchParams.pending === 'true'
  const orderId = searchParams.order

  let credits = 0
  let planName = ''
  let amount = 0

  if (orderId) {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return (
        <div className="min-h-screen bg-muted/50 flex items-center justify-center p-6">
          <div className="bg-card rounded-2xl border border-border p-10 max-w-md w-full text-center shadow-sm">
            <h1 className="text-2xl font-bold text-foreground mb-3">Inicia sesión</h1>
            <p className="text-muted-foreground mb-6">Debes iniciar sesión para ver esta página.</p>
            <Link href="/login" className="text-primary hover:underline">Ir al login</Link>
          </div>
        </div>
      )
    }

    const { data: orderData } = await supabase
      .from('orders')
      .select('*')
      .eq('id', orderId)
      .eq('user_id', user.id)
      .single()

    const order = orderData as Order | null

    if (order) {
      credits = order.credits_purchased
      planName = order.plan
      amount = order.amount_clp
    }
  }

  return (
    <div className="min-h-screen bg-muted/50 flex items-center justify-center p-6">
      <PaymentSuccessTracker
        orderId={orderId ?? null}
        pending={isPending}
        plan={planName || undefined}
        credits={credits || undefined}
        amount={amount || undefined}
      />
          <div className="bg-card rounded-2xl border border-border p-10 max-w-md w-full text-center shadow-sm">
        {isPending ? (
          <>
            <div className="w-16 h-16 bg-warning-100 rounded-full flex items-center justify-center mx-auto mb-6">
              <Clock className="w-8 h-8 text-warning-600 dark:text-warning-500" />
            </div>
            <h1 className="text-2xl font-bold text-foreground mb-3">Pago en proceso</h1>
            <p className="text-muted-foreground mb-6">
              Tu pago está siendo procesado. Recibirás un email de confirmación cuando se acrediten los créditos (usualmente en minutos).
            </p>
          </>
        ) : (
          <>
            <div className="w-16 h-16 bg-success-100 rounded-full flex items-center justify-center mx-auto mb-6">
              <CheckCircle2 className="w-8 h-8 text-success-600 dark:text-success-500" />
            </div>
            <h1 className="text-2xl font-bold text-foreground mb-3">¡Pago exitoso!</h1>
            <p className="text-muted-foreground mb-6">
              Tu compra fue procesada correctamente. Los créditos ya están disponibles en tu cuenta.
            </p>
          </>
        )}

        {credits > 0 && (
          <div className="bg-accent border border-border rounded-xl p-5 mb-6 text-left">
            <p className="text-xs text-accent-foreground font-medium mb-3 uppercase tracking-wide">Resumen de compra</p>
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Plan</span>
                <span className="font-medium capitalize">{planName}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Créditos</span>
                <span className="font-medium text-accent-foreground">+{credits} análisis</span>
              </div>
              {amount > 0 && (
                <div className="flex justify-between text-sm border-t border-border pt-2 mt-2">
                  <span className="text-muted-foreground">Total pagado</span>
                  <span className="font-semibold">{formatCLP(amount)}</span>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-3">
          <Link
            href="/analisis"
            className="flex items-center justify-center gap-2 py-3 bg-primary text-primary-foreground rounded-xl font-medium hover:bg-primary/90 transition-colors"
          >
            Analizar estado de cuenta
            <ArrowRight className="w-4 h-4" />
          </Link>
          <Link href="/dashboard" className="text-sm text-muted-foreground hover:text-foreground">
            Volver al dashboard
          </Link>
        </div>
      </div>
    </div>
  )
}
