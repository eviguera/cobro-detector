import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import { EmptyState } from './empty-state'

describe('EmptyState', () => {
  it('renderiza título y descripción', () => {
    render(<EmptyState title="Sin datos" description="No hay nada todavía" />)
    expect(screen.getByText('Sin datos')).toBeInTheDocument()
    expect(screen.getByText('No hay nada todavía')).toBeInTheDocument()
  })

  it('expone role="status" y aria-live="polite" para lectores de pantalla', () => {
    render(<EmptyState title="Vacío" />)
    const node = screen.getByRole('status')
    expect(node).toHaveAttribute('aria-live', 'polite')
  })

  it('renderiza la acción cuando se provee', () => {
    render(<EmptyState title="Vacío" action={<button type="button">Crear</button>} />)
    expect(screen.getByRole('button', { name: 'Crear' })).toBeInTheDocument()
  })
})
