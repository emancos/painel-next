// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import React from 'react'

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  motion: {
    div: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  },
}))

import { FeaturedTicket, FeaturedTicketData } from '../FeaturedTicket'

const baseTicket: FeaturedTicketData = {
  id: 't1',
  formattedTicket: 'P007',
  ticketPrefix: 'P',
  ticketNumber: 7,
  customerName: 'Maria S.',
  serviceName: 'Atendimento Prioritário',
  priorityName: 'Prioritário',
  priorityColor: '#F59E0B',
  locationFormatted: 'Térreo • Sala 101 • Guichê 02',
  locationPlace: 'Guichê 02',
  locationShort: '02',
  floorName: 'Térreo',
  roomName: 'Sala 101',
}

describe('FeaturedTicket', () => {
  it('exibe estado vazio quando não há senha em destaque', () => {
    render(<FeaturedTicket ticket={null} />)
    expect(screen.getByText(/Aguardando Próxima Chamada/i)).toBeInTheDocument()
  })

  it('exibe senha prioritária em amarelo (amber) com dados do atendimento', () => {
    const { container } = render(<FeaturedTicket ticket={baseTicket} theme="dark" />)
    expect(screen.getByText('Prioritário')).toBeInTheDocument()
    expect(screen.getByText('007')).toBeInTheDocument()
    expect(screen.getByText('Maria S.')).toBeInTheDocument()
    expect(container.innerHTML).toContain('amber')
    expect(container.innerHTML).not.toContain('border-red-500')
  })

  it('exibe senha de urgência / especial (80+ / PCD) em vermelho (red)', () => {
    const urgentTicket: FeaturedTicketData = {
      ...baseTicket,
      id: 't2',
      formattedTicket: 'U001',
      ticketPrefix: 'U',
      ticketNumber: 1,
      priorityName: 'Urgência (80+ / PCD)',
      priorityColor: '#EF4444',
    }
    const { container } = render(<FeaturedTicket ticket={urgentTicket} theme="light" />)
    expect(screen.getByText('Urgência (80+ / PCD)')).toBeInTheDocument()
    expect(container.innerHTML).toContain('from-red-600')
    expect(container.innerHTML).toContain('text-red-600')
  })
})
