import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import fs from 'node:fs'
import path from 'node:path'
import { BankLogo } from './bank-logo'
import { BANK_LOGO_SLUGS } from '@/lib/bank-logo'

describe('BankLogo', () => {
  it('renderiza next/image con src del SVG, alt, tamaño fijo y object-contain para banco conocido', () => {
    render(<BankLogo bank="Banco Santander" />)
    const img = screen.getByRole('img', { name: 'Banco Santander' })
    expect(img).toHaveAttribute('src', expect.stringContaining('/banks/santander.svg'))
    expect(img).toHaveAttribute('width', '32')
    expect(img).toHaveAttribute('height', '32')
    expect(img).toHaveClass('object-contain')
  })

  it('respeta size personalizado manteniendo width=height', () => {
    render(<BankLogo bank="Itaú" size={48} />)
    const img = screen.getByRole('img', { name: 'Itaú' })
    expect(img).toHaveAttribute('width', '48')
    expect(img).toHaveAttribute('height', '48')
    expect(img.getAttribute('src')).toContain('/banks/itau.svg')
  })

  it('tiene los 10 archivos SVG en public/banks y los resuelve por nombre', () => {
    for (const slug of BANK_LOGO_SLUGS) {
      const filePath = path.join(process.cwd(), 'public', 'banks', `${slug}.svg`)
      expect(fs.existsSync(filePath)).toBe(true)
      expect(fs.readFileSync(filePath, 'utf8')).toContain('viewBox="0 0 64 64"')
    }

    const { container } = render(<BankLogo bank="Banco Ripley" />)
    expect(container.querySelector('img')?.getAttribute('src')).toContain('/banks/ripley.svg')
  })

  it('marca como decorativo (alt="" y aria-hidden) cuando hay texto del banco al lado', () => {
    const { container } = render(<BankLogo bank="BCI" decorative />)
    const img = container.querySelector('img')
    expect(img).not.toBeNull()
    expect(img).toHaveAttribute('alt', '')
    expect(img).toHaveAttribute('aria-hidden', 'true')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it('muestra fallback circular con iniciales y tamaño fijo para banco desconocido', () => {
    const { container } = render(<BankLogo bank="Banco Desconocido" size={40} />)
    expect(container.querySelector('img')).toBeNull()

    const fallback = screen.getByRole('img', { name: 'Banco Desconocido' })
    expect(fallback).toHaveTextContent('BD')
    expect(fallback).toHaveClass('rounded-full')
    expect(fallback.style.width).toBe('40px')
    expect(fallback.style.height).toBe('40px')
    expect(fallback.style.backgroundColor).not.toBe('')
  })

  it('usa "?" y "Banco no detectado" cuando bank es null o undefined', () => {
    const { rerender } = render(<BankLogo bank={null} />)
    expect(screen.getByRole('img', { name: 'Banco no detectado' })).toHaveTextContent('?')

    rerender(<BankLogo />)
    expect(screen.getByRole('img', { name: 'Banco no detectado' })).toHaveTextContent('?')
  })

  it('fallback decorativo se oculta de lectores de pantalla', () => {
    render(<BankLogo bank="Banco Desconocido" decorative />)
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.getByText('BD')).toHaveAttribute('aria-hidden', 'true')
  })

  it('cae al fallback con iniciales si la imagen falla al cargar', () => {
    const { container } = render(<BankLogo bank="Banco Santander" size={36} />)
    const img = container.querySelector('img')
    expect(img).not.toBeNull()
    fireEvent.error(img as HTMLImageElement)

    expect(container.querySelector('img')).toBeNull()
    const fallback = screen.getByRole('img', { name: 'Banco Santander' })
    expect(fallback).toHaveTextContent('BS')
    expect(fallback.style.width).toBe('36px')
    expect(fallback.style.height).toBe('36px')
  })
})
