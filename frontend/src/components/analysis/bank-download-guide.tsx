'use client'

import { useState, useEffect } from 'react'
import { ChevronDown, Download, Mail, Building2 } from 'lucide-react'
import { Card } from '@/components/ui/card'

interface BankStep {
  name: string
  steps: string[]
}

const BANK_STEPS: BankStep[] = [
  {
    name: 'Santander',
    steps: [
      'Ingresa a Santander.cl o a la app Santander.',
      'Ve a "Cuentas" → tu cuenta corriente/vista → "Cartola".',
      'Elige el período (mes) y descarga en PDF o Excel.',
    ],
  },
  {
    name: 'BCI',
    steps: [
      'Ingresa a BCI.cl o a la app BCI.',
      'Menú "Cuentas" → "Cartola electrónica".',
      'Selecciona la cuenta y el mes, luego "Descargar".',
    ],
  },
  {
    name: 'Banco de Chile',
    steps: [
      'Ingresa a BancoChile.cl o a la app Banco de Chile.',
      'Ve a "Cuentas" → "Cartola" → elige la cuenta.',
      'Selecciona el período y descarga en PDF/Excel.',
    ],
  },
  {
    name: 'BancoEstado',
    steps: [
      'Ingresa a BancoEstado.cl o a la app BancoEstado.',
      'Ve a "Mis cuentas" → "Cartola de cuenta".',
      'Elige el mes y descarga el archivo.',
    ],
  },
  {
    name: 'Itaú',
    steps: [
      'Ingresa a Itau.cl o a la app Itaú.',
      'Ve a "Cuentas" → "Cartola" y selecciona la cuenta.',
      'Elige el período y descarga en PDF o Excel.',
    ],
  },
  {
    name: 'Scotiabank',
    steps: [
      'Ingresa a Scotiabank.cl o a la app Scotia Móvil.',
      'Ve a "Cuentas" → "Cartola electrónica".',
      'Selecciona cuenta, período y descarga.',
    ],
  },
  {
    name: 'Security',
    steps: [
      'Ingresa a BancoSecurity.cl o a la app Security.',
      'Ve a "Cuentas" → "Cartola".',
      'Elige el mes y descarga el archivo.',
    ],
  },
  {
    name: 'Falabella',
    steps: [
      'Ingresa a BancoFalabella.cl o a la app Falabella.',
      'Ve a "Cuentas" → "Cartola de cuenta".',
      'Selecciona el período y descarga.',
    ],
  },
  {
    name: 'Ripley',
    steps: [
      'Ingresa a BancoRipley.cl o a la app Ripley.',
      'Ve a "Cuentas" → "Cartola".',
      'Elige el mes y descarga en PDF.',
    ],
  },
]

const STORAGE_KEY = 'cobrodetector:bankGuideSeen'

export default function BankDownloadGuide() {
  const [open, setOpen] = useState(true)
  const [bank, setBank] = useState<string>(BANK_STEPS[0].name)

  useEffect(() => {
    try {
      if (window.localStorage.getItem(STORAGE_KEY) === '1') setOpen(false)
    } catch {
      // ignore
    }
  }, [])

  const toggle = () => {
    setOpen((prev) => {
      const next = !prev
      if (!next) {
        try {
          window.localStorage.setItem(STORAGE_KEY, '1')
        } catch {
          // ignore
        }
      }
      return next
    })
  }

  const selected = BANK_STEPS.find((b) => b.name === bank) ?? BANK_STEPS[0]

  return (
    <Card className="overflow-hidden">
      <button
        type="button"
        onClick={toggle}
        className="flex w-full items-center justify-between gap-3 p-4 text-left transition-colors hover:bg-secondary/30"
        aria-expanded={open}
      >
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Download className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <p className="text-sm font-semibold text-foreground">¿No tienes tu cartola?</p>
            <p className="text-xs text-muted-foreground">
              Te mostramos cómo descargarla en tu banco en 3 pasos.
            </p>
          </div>
        </div>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <div className="border-t border-border p-4 space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {BANK_STEPS.map((b) => (
              <button
                key={b.name}
                type="button"
                onClick={() => setBank(b.name)}
                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  bank === b.name
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border/70 bg-secondary/40 text-muted-foreground hover:text-foreground'
                }`}
              >
                {b.name}
              </button>
            ))}
          </div>

          <div className="rounded-xl border border-border/70 bg-secondary/30 p-4">
            <div className="flex items-center gap-2 mb-2">
              <Building2 className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <p className="text-[12px] font-semibold text-foreground">{selected.name}</p>
            </div>
            <ol className="space-y-1.5 pl-5 text-[12px] leading-snug text-muted-foreground list-decimal">
              {selected.steps.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>
          </div>

          <a
            href="mailto:soporte@cobrodetector.cl?subject=Ayuda%20para%20descargar%20cartola"
            className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-primary hover:underline"
          >
            <Mail className="h-3.5 w-3.5" aria-hidden="true" />
            Escríbenos y te ayudamos
          </a>
        </div>
      ) : null}
    </Card>
  )
}
