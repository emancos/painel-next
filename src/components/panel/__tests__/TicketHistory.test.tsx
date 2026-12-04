// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import React from 'react'

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  motion: {
    div: ({ children, layout: _layout, ...props }: any) => <div {...props}>{children}</div>,
  },
}))

import { TicketHistory, HistoryTicketItem } from '../TicketHistory'

const items: HistoryTicketItem[] = [
  {
    id: 'h1',
    formattedTicket: 'U001',
    serviceName: 'Urgência',
    priorityName: 'Urgência',
    priorityColor: '#8B5CF6', // cor antiga/errada para testar padronização
    locationFormatted: 'Térreo • Mesa 01',
    locationPlace: 'Mesa 01',
  },
  {
    id: 'h2',
    formattedTicket: 'P002',
    serviceName: 'Prioritário',
    priorityName: 'Prioritário',
    priorityColor: '#10B981', // cor antiga/errada para testar padronização
    locationFormatted: 'Térreo • Guichê 02',
    locationPlace: 'Guichê 02',
  },
]

describe('TicketHistory', () => {
  it('exibe estado vazio quando não há histórico', () => {
    render(<TicketHistory history={[]} />)
    expect(screen.getByText(/Nenhum chamado anterior registrado/i)).toBeInTheDocument()
  })

  it('renderiza bordas vermelhas para urgência e amarelas para prioridade no layout classic', () => {
    const { container } = render(<TicketHistory history={items} variant="classic" />)
    expect(screen.getByText('U001')).toBeInTheDocument()
    expect(screen.getByText('P002')).toBeInTheDocument()
    expect(container.innerHTML).toContain('border-l-red-500')
    expect(container.innerHTML).toContain('border-l-amber-500')
  })

  it('renderiza corretamente no layout compact com prefixo colorido por prioridade', () => {
    const { container } = render(<TicketHistory history={items} variant="compact" theme="light" />)
    expect(screen.getByText('Chamada Anterior')).toBeInTheDocument()
    expect(container.innerHTML).toContain('text-red-600')
  })
})
