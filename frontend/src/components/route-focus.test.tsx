import '@testing-library/jest-dom'
import { render } from '@testing-library/react'
import React from 'react'

const mockPathname = jest.fn(() => '/')
jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname(),
}))

import { RouteFocus } from './route-focus'

describe('RouteFocus', () => {
  beforeEach(() => {
    document.body.innerHTML = '<main id="main-content" tabindex="-1"></main>'
    jest.clearAllMocks()
  })

  it('enfoca #main-content cuando cambia la ruta', () => {
    mockPathname.mockReturnValue('/dashboard')
    render(<RouteFocus />)
    const main = document.getElementById('main-content') as HTMLElement
    expect(document.activeElement).toBe(main)
  })
})
