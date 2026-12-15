'use client'

import { usePathname } from 'next/navigation'
import { useEffect } from 'react'

/**
 * Mueve el foco al contenedor principal (`#main-content`) cuando cambia la
 * ruta. Mejora la navegación por teclado y lectores de pantalla en una SPA:
 * cada transición de página se anuncia en lugar de quedar el foco en el link
 * que se acabó de activar. Solo actúa si el contenedor existe y es focusable
 * (tabIndex={-1}); si no, no hace nada (evita romper páginas sin main).
 */
export function RouteFocus() {
  const pathname = usePathname()

  useEffect(() => {
    const main = document.getElementById('main-content')
    if (!main) return
    // Evita robar el foco si el usuario ya está dentro del contenido principal
    // (por ejemplo, al enviar un formulario que no cambia de ruta).
    if (main.contains(document.activeElement) && document.activeElement !== document.body) {
      return
    }
    try {
      main.focus({ preventScroll: false })
    } catch {
      // Algunos navegadores antiguos no soportan el objeto de opciones.
      main.focus()
    }
    // Lleva la vista al inicio para que el encabezado de la nueva página sea visible.
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
  }, [pathname])

  return null
}
