'use client'

import { LogOut } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'

export function LogoutButton() {
  const handleLogout = async () => {
    const supabase = createClient()
    await supabase.auth.signOut()
    window.location.href = '/'
  }

  return (
    <button
      onClick={handleLogout}
      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground dark:hover:text-foreground hover:bg-secondary dark:hover:bg-secondary/60 rounded-xl transition-all duration-200"
    >
      <LogOut className="w-3.5 h-3.5" />
      Cerrar sesión
    </button>
  )
}
