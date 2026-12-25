'use client'

import { useState } from 'react'
import Image from 'next/image'
import { bankColorFromName, bankInitials, bankSlugFromName } from '@/lib/bank-logo'
import { cn } from '@/lib/utils'

interface BankLogoProps {
  bank?: string | null
  size?: number
  className?: string
  /** true cuando el nombre del banco ya aparece como texto al lado (evita redundancia en lectores). */
  decorative?: boolean
}

export function BankLogo({
  bank,
  size = 32,
  className,
  decorative = false,
}: BankLogoProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const slug = bankSlugFromName(bank)
  const src = slug ? `/banks/${slug}.svg` : null
  const label = bank?.trim() ? bank : 'Banco no detectado'

  if (src && failedSrc !== src) {
    return (
      <Image
        src={src}
        alt={decorative ? '' : label}
        aria-hidden={decorative ? true : undefined}
        width={size}
        height={size}
        className={cn('shrink-0 object-contain', className)}
        unoptimized
        priority={false}
        onError={() => setFailedSrc(src)}
      />
    )
  }

  return (
    <span
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative ? true : undefined}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold leading-none text-white',
        className,
      )}
      style={{
        width: size,
        height: size,
        minWidth: size,
        minHeight: size,
        backgroundColor: bankColorFromName(bank),
        fontSize: Math.max(10, Math.round(size * 0.38)),
      }}
    >
      {bankInitials(bank)}
    </span>
  )
}
