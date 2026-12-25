import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import React from 'react'
import { BankLogo } from './bank-logo'

describe('BankLogo', () => {
  it('renderiza el SVG del banco conocido con src, alt y tamaño por defecto 32', () => {
    render(<BankLogo bank="Banco Santander" />)
    const img = screen.getByRole('img', { name: 'Banco Santander' })

    expect(img.tagName).toBe('IMG')
    expect(img.getAttribute('src')).toMatch(/\/banks\/santander\.svg(\?.*)?$/)
    expect(img).toHaveAttribute('width', '32')
    expect(img).toHaveAttribute('height', '32')
    expect(img).toHaveClass('object-contain')
  })

  it('resuelve slugs y nombres con acentos o alias', () => {
    const { rerender } = render(<BankLogo bank="Itaú" />)
    expect(screen.getByRole('img').getAttribute('src')).toMatch(/\/banks\/itau\.svg$/)

    rerender(<BankLogo bank="scotia" />)
    expect(screen.getByRole('img').getAttribute('src')).toMatch(/\/banks\/scotiabank\.svg$/)

    rerender(<BankLogo bank="Banco de Chile" />)
    expect(screen.getByRole('img').getAttribute('src')).toMatch(/\/banks\/chile\.svg$/)

    rerender(<BankLogo bank="BancoEstado" />)
    expect(screen.getByRole('img').getAttribute('src')).toMatch(/\/banks\/estado\.svg$/)
  })

  it('mantiene tamaño fijo y simétrico con size personalizado', () => {
    render(<BankLogo bank="BCI" size={48} className="custom-class" />)
    const img = screen.getByRole('img', { name: 'BCI' })

    expect(img).toHaveAttribute('width', '48')
    expect(img).toHaveAttribute('height', '48')
    expect(img).toHaveStyle({ width: '48px', height: '48px' })
    expect(img.parentElement).toHaveStyle({ width: '48px', height: '48px' })
    expect(img.parentElement).toHaveClass('custom-class')
  })

  it('muestra fallback con iniciales, círculo simétrico y alt accesible para banco desconocido', () => {
    render(<BankLogo bank="Banco BICE" size={40} />)

    expect(screen.queryByRole('img', { name: /santander/i })).toBeNull()
    expect(document.querySelector('img')).toBeNull()

    const fallback = screen.getByRole('img', { name: 'Banco BICE' })
    expect(fallback).toHaveTextContent('BB')
    expect(fallback).toHaveStyle({ width: '40px', height: '40px' })
    expect(fallback).toHaveClass('rounded-full')
    expect(fallback.style.backgroundColor).not.toBe('')
  })

  it('usa alt "Banco no detectado" cuando bank es null o vacío', () => {
    const { rerender } = render(<BankLogo bank={null} />)
    expect(screen.getByRole('img', { name: 'Banco no detectado' })).toHaveTextContent('??')

    rerender(<BankLogo bank="" />)
    expect(screen.getByRole('img', { name: 'Banco no detectado' })).toBeInTheDocument()
  })

  it('cae al fallback con iniciales si falla la carga del logo', () => {
    render(<BankLogo bank="Banco Falabella" />)
    const img = screen.getByRole('img', { name: 'Banco Falabella' })
    expect(img.getAttribute('src')).toMatch(/\/banks\/falabella\.svg$/)

    fireEvent.error(img)

    const fallback = screen.getByRole('img', { name: 'Banco Falabella' })
    expect(fallback).toHaveAttribute('data-testid', 'bank-logo-fallback')
    expect(fallback).toHaveTextContent('BF')
    expect(document.querySelector('img')).toBeNull()
  })

  it('permite modo decorativo (alt vacío y aria-hidden) junto al texto del banco', () => {
    const { container } = render(<BankLogo bank="BCI" decorative />)
    const img = container.querySelector('img')
    expect(img).not.toBeNull()
    expect(img).toHaveAttribute('alt', '')
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true')
  })
})
