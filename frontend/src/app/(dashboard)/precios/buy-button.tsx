'use client'

import { useState } from 'react'
import { Loader2, ShoppingCart, ArrowRight, Percent } from 'lucide-react'
import type { Plan } from '@/domain'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'
import { createPaymentPreference } from '@/infrastructure/http/payment-api'
import { trackEvent } from '@/lib/product-events'
import { isTrustedPaymentUrl } from '@/lib/payment-url'
import { formatPrice, isPercentagePlan } from '@/lib/plans'
import { cn } from '@/lib/utils'

interface BuyButtonProps {
  plan: Plan
  variant?: 'highlighted' | 'default' | 'platino'
}

export function BuyButton({ plan, variant = 'default' }: BuyButtonProps) {
  const [loading, setLoading] = useState(false)
  const percentage = isPercentagePlan(plan)

  const handleBuy = async () => {
    if (percentage) {
      window.location.href = '/analisis?plan=platino'
      return
    }

    setLoading(true)
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()

      if (!user || !user.email) {
        toast.error('Debes iniciar sesión para comprar')
        return
      }

      const pref = await createPaymentPreference({
        userId: user.id,
        userEmail: user.email,
        userName: user.user_metadata?.full_name ?? null,
        planKey: plan.key,
        appUrl: window.location.origin,
      })

      const payUrl = pref.init_point ?? ''
      if (!isTrustedPaymentUrl(payUrl)) {
        toast.error('No se pudo obtener un link de pago válido')
        return
      }

      void trackEvent('payment_initiated', { plan: plan.key, amount_clp: plan.price })
      window.location.href = payUrl
    } catch {
      toast.error('Error de conexión. Intenta nuevamente.')
    } finally {
      setLoading(false)
    }
  }

  // Paleta unificada: azul para compra directa, esmeralda para el plan a éxito.
  const classes =
    variant === 'platino'
      ? 'bg-success-600 text-white hover:bg-success-700 dark:bg-success-500 dark:text-[#081f18] dark:hover:bg-success-600 dark:hover:text-[#081f18] shadow-sm'
      : variant === 'highlighted'
        ? 'bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm'
        : 'border border-brand-200 bg-brand-50 text-brand-700 hover:bg-brand-100 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300 dark:hover:bg-brand-500/20'

  return (
    <button
      type="button"
      onClick={handleBuy}
      disabled={loading}
      className={cn(
        'flex w-full items-center justify-center gap-2 rounded-xl py-3 text-sm font-medium transition-colors disabled:opacity-60',
        classes
      )}
    >
      {loading ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" />
          Preparando pago...
        </>
      ) : percentage ? (
        <>
          <Percent className="h-4 w-4" />
          Empezar sin costo fijo
          <ArrowRight className="h-4 w-4" />
        </>
      ) : (
        <>
          <ShoppingCart className="h-4 w-4" />
          Comprar {plan.name} · {formatPrice(plan.price)}
        </>
      )}
    </button>
  )
}
