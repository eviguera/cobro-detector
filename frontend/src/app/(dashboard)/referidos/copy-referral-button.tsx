'use client'

import { useState } from 'react'
import { Clipboard, Check } from 'lucide-react'
import { Button } from '@/components/ui/button'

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
    <Button
      type="button"
      onClick={handleCopy}
      variant={copied ? 'success' : 'default'}
      aria-live="polite"
    >
      {copied ? <Check className="w-4 h-4" /> : <Clipboard className="w-4 h-4" />}
      {copied ? 'Copiado' : 'Copiar'}
    </Button>
  )
}
