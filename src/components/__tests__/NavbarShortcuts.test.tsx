// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import React from 'react'

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
}))

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}))

import { NavbarShortcuts } from '../NavbarShortcuts'

describe('NavbarShortcuts', () => {
  it('exibe apenas Hub, Painel TV e Login para visitantes anônimos', () => {
    render(<NavbarShortcuts user={null} unitId="unit-1" />)
    expect(screen.getByTitle('Hub')).toBeInTheDocument()
    expect(screen.getByTitle('Painel TV')).toBeInTheDocument()
    expect(screen.getByTitle('Login Operador')).toBeInTheDocument()
    expect(screen.queryByTitle('Administração')).not.toBeInTheDocument()
    expect(screen.queryByTitle('Atendimento')).not.toBeInTheDocument()
  })

  it('oculta Hub, Atendimento e Administração para perfil TRIAGE', () => {
    render(<NavbarShortcuts user={{ id: 'u1', role: 'TRIAGE' }} unitId="unit-1" />)
    expect(screen.getByTitle('Triagem')).toBeInTheDocument()
    expect(screen.getByTitle('Painel TV')).toBeInTheDocument()
    expect(screen.queryByTitle('Hub')).not.toBeInTheDocument()
    expect(screen.queryByTitle('Atendimento')).not.toBeInTheDocument()
    expect(screen.queryByTitle('Administração')).not.toBeInTheDocument()
  })

  it('exibe Administração exclusivamente para perfil ADMIN', () => {
    const { rerender } = render(<NavbarShortcuts user={{ id: 'u2', role: 'ATTENDANT' }} unitId="unit-1" />)
    expect(screen.getByTitle('Atendimento')).toBeInTheDocument()
    expect(screen.queryByTitle('Administração')).not.toBeInTheDocument()

    rerender(<NavbarShortcuts user={{ id: 'u3', role: 'ADMIN' }} unitId="unit-1" />)
    expect(screen.getByTitle('Administração')).toBeInTheDocument()
    expect(screen.getByTitle('Atendimento')).toBeInTheDocument()
    expect(screen.getByTitle('Triagem')).toBeInTheDocument()
  })
})
