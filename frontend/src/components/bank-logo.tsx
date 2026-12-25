'use client'

import { useState } from 'react'
import Image from 'next/image'
import { bankFallbackColor, bankInitials, bankSlugFromName } from '@/lib/bank-logo'
import { cn } from '@/lib/utils'

export interface BankLogoProps {
  bank?: string | null
  size?: number
  className?: string
  /** Cuando el nombre del banco ya está visible al lado, evita lectura duplicada en lectores de pantalla. */
  decorative?: boolean
}

export function BankLogo({ bank, size = 32, className, decorative = false }: BankLogoProps) {
  const slug = bankSlugFromName(bank)
  const src = slug ? `/banks/${slug}.svg` : null
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  const label = bank && bank.trim() ? bank.trim() : 'Banco no detectado'
  const showFallback = !src || failedSrc === src

  if (showFallback) {
    return (
      <span
        role={decorative ? undefined : 'img'}
        aria-label={decorative ? undefined : label}
        aria-hidden={decorative ? true : undefined}
        title={label}
        data-testid="bank-logo-fallback"
        className={cn(
          'inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold leading-none text-white',
          className
        )}
        style={{
          width: size,
          height: size,
          backgroundColor: bankFallbackColor(bank),
          fontSize: Math.max(9, Math.round(size * 0.38)),
        }}
      >
        {bankInitials(bank)}
      </span>
    )
  }

  return (
    <span
      aria-hidden={decorative ? true : undefined}
      className={cn('inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
    >
      <Image
        src={src}
        alt={decorative ? '' : label}
        width={size}
        height={size}
        unoptimized
        priority={false}
        onError={() => setFailedSrc(src)}
        className="object-contain"
        style={{ width: size, height: size }}
      />
    </span>
  )
}

export default BankLogo
