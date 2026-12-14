'use client'

import { useState } from 'react'
import { Clipboard, Check } from 'lucide-react'

interface CopyReferralButtonProps {
  referralUrl: string
}

export function CopyReferralButton({ referralUrl }: CopyReferralButtonProps) {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(referralUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Fallback para navegadores sin permiso de clipboard.
      setCopied(false)
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`flex items-center gap-1.5 px-4 py-3 rounded-xl text-sm font-medium transition-colors shadow-sm ${
        copied
          ? 'bg-success-600 text-white hover:bg-success-700 dark:bg-success-500 dark:text-[#081f18] dark:hover:bg-success-600 dark:hover:text-[#081f18]'
          : 'bg-primary text-primary-foreground hover:bg-primary/90'
      }`}
      aria-live="polite"
    >
      {copied ? <Check className="w-4 h-4" /> : <Clipboard className="w-4 h-4" />}
      {copied ? 'Copiado' : 'Copiar'}
    </button>
  )
}
