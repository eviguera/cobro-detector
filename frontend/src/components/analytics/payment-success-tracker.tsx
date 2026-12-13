'use client'

import { useEffect, useRef } from 'react'
import { capturePostHogEvent } from '@/lib/posthog'

interface PaymentSuccessTrackerProps {
  orderId: string | null
  pending: boolean
  plan?: string
  credits?: number
  amount?: number
}

/**
 * Emite `payment_success` (o `payment_pending`) una sola vez por orden y
 * sesión de navegador. La página de retorno de MercadoPago puede recargarse;
 * sin el guard veríamos eventos duplicados.
 */
export function PaymentSuccessTracker({
  orderId,
  pending,
  plan,
  credits,
  amount,
}: PaymentSuccessTrackerProps) {
  const sent = useRef(false)

  useEffect(() => {
    if (sent.current || !orderId) return
    sent.current = true

    const event = pending ? 'payment_pending' : 'payment_success'
    const storageKey = `cd_tracked_${event}_${orderId}`

    try {
      if (window.sessionStorage.getItem(storageKey)) return
      window.sessionStorage.setItem(storageKey, '1')
    } catch {
      // sessionStorage bloqueado: se permite el duplicado antes que omitir el evento.
    }

    capturePostHogEvent(event, { order_id: orderId, plan, credits, amount })
  }, [orderId, pending, plan, credits, amount])

  return null
}
