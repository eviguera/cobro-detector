'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { LayoutDashboard, FileSearch, History, CreditCard, Menu } from 'lucide-react'
import { cn } from '@/lib/utils'

const items = [
  { href: '/dashboard', icon: LayoutDashboard, label: 'Panel' },
  { href: '/analisis', icon: FileSearch, label: 'Analizar' },
  { href: '/historial', icon: History, label: 'Historial' },
  { href: '/precios', icon: CreditCard, label: 'Créditos' },
]

export function BottomNav() {
  const pathname = usePathname()

  const openMenu = () => {
    window.dispatchEvent(new Event('cobrodetector:open-mobile-sidebar'))
  }

  return (
    <nav
      aria-label="Navegacion inferior"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 backdrop-blur-xl lg:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <ul className="grid grid-cols-5">
        {items.map((item) => {
          const isActive =
            pathname === item.href ||
            (item.href !== '/dashboard' && pathname.startsWith(`${item.href}/`)) ||
            (item.href === '/dashboard' && pathname === '/dashboard')
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors',
                  isActive ? 'text-primary' : 'text-muted-foreground'
                )}
              >
                <item.icon className="h-5 w-5" aria-hidden="true" />
                <span>{item.label}</span>
              </Link>
            </li>
          )
        })}
        <li>
          <button
            type="button"
            onClick={openMenu}
            className="flex min-h-[56px] w-full flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
            <span>Menú</span>
          </button>
        </li>
      </ul>
    </nav>
  )
}
