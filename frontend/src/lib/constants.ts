// Banks — keyword → display name
export const BANKS: Record<string, string> = {
  santander: 'Banco Santander',
  bci: 'BCI',
  chile: 'Banco de Chile',
  estado: 'BancoEstado',
  itau: 'Itaú',
  itaú: 'Itaú',
  scotiabank: 'Scotiabank',
  scotia: 'Scotiabank',
  security: 'Banco Security',
  falabella: 'Banco Falabella',
  ripley: 'Banco Ripley',
  corpbanca: 'CorpBanca',
}

// Severity levels — tokens semánticos (danger/warning/brand) del design system v2
export const SEVERITY: Record<string, { label: string; color: string; badgeStyle: string; borderStyle: string }> = {
  high: {
    label: 'Alta prioridad',
    color: 'bg-danger-50 dark:bg-danger-500/10 border-danger-200 dark:border-danger-500/20 text-danger-700 dark:text-danger-500',
    badgeStyle: 'background:var(--danger-50);color:var(--danger-600);',
    borderStyle: 'border-left-color:var(--danger-500);',
  },
  medium: {
    label: 'Media prioridad',
    color: 'bg-warning-50 dark:bg-warning-500/10 border-warning-200 dark:border-warning-500/20 text-warning-700 dark:text-warning-500',
    badgeStyle: 'background:var(--warning-50);color:var(--warning-600);',
    borderStyle: 'border-left-color:var(--warning-500);',
  },
  low: {
    label: 'Baja prioridad',
    color: 'bg-brand-50 dark:bg-brand-500/10 border-brand-200 dark:border-brand-500/20 text-brand-700 dark:text-brand-300',
    badgeStyle: 'background:var(--brand-50);color:var(--brand-700);',
    borderStyle: 'border-left-color:var(--brand-500);',
  },
}

// Anomaly types
export const ANOMALY_TYPES: Record<string, string> = {
  duplicate_commission: 'Comisión duplicada',
  duplicate_charge: 'Cobro duplicado',
  installment_error: 'Error en cuotas',
  unknown_charge: 'Cargo no reconocido',
  incorrect_charge: 'Cobro incorrecto',
}

// Analysis status
export const ANALYSIS_STATUS: Record<string, string> = {
  pending: 'Pendiente',
  claimed: 'Reclamado',
  recovered: 'Recuperado',
  dismissed: 'Descartado',
  processing: 'Procesando',
  completed: 'Completado',
  awaiting_payment: 'Pendiente de pago',
  failed: 'Error',
  error: 'Error',
}


