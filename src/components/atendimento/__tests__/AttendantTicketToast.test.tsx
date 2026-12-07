// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import React from 'react'
import { AttendantTicketToast } from '../AttendantTicketToast'

describe('AttendantTicketToast', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('não renderiza nada quando ticket é null', () => {
    const { container } = render(<AttendantTicketToast ticket={null} onDismiss={vi.fn()} />)
    expect(container.firstChild).toBeNull()
  })

  it('exibe senha, cor padronizada e dispara onCallNow quando canCallNow=true', () => {
    const onCallNow = vi.fn()
    const onDismiss = vi.fn()
    const ticket = {
      ticketId: 't-1',
      formattedTicket: 'P010',
      serviceId: 's-1',
      serviceName: 'Atendimento Geral',
      priorityId: 2,
      priorityName: 'Prioritário',
      priorityColor: '#10B981',
      customerName: 'Carlos',
    }

    render(
      <AttendantTicketToast
        ticket={ticket}
        onDismiss={onDismiss}
        onCallNow={onCallNow}
        canCallNow={true}
      />
    )

    expect(screen.getByText('P010')).toBeInTheDocument()
    const badge = screen.getByText('Prioritário')
    expect(badge).toHaveStyle({ color: '#F59E0B' })

    fireEvent.click(screen.getByTitle(/Chamar esta senha/i))
    expect(onCallNow).toHaveBeenCalledWith(ticket)
  })

  it('fecha automaticamente após durationMs', () => {
    vi.useFakeTimers()
    const onDismiss = vi.fn()

    render(
      <AttendantTicketToast
        ticket={{
          ticketId: 't-2',
          formattedTicket: 'A001',
          serviceId: 's-1',
          serviceName: 'Geral',
          priorityId: 1,
          priorityName: 'Normal',
        }}
        onDismiss={onDismiss}
        durationMs={3000}
      />
    )

    vi.advanceTimersByTime(3000)
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('mantém o popup fixo quando durationMs=0 e aplica classe de posição configurada', () => {
    vi.useFakeTimers()
    const onDismiss = vi.fn()

    const { container } = render(
      <AttendantTicketToast
        ticket={{
          ticketId: 't-3',
          formattedTicket: 'U005',
          serviceId: 's-1',
          serviceName: 'Urgência',
          priorityId: 3,
          priorityName: 'Urgência',
        }}
        onDismiss={onDismiss}
        durationMs={0}
        position="bottom-left"
      />
    )

    expect(screen.getByText('Fixo')).toBeInTheDocument()
    expect(container.firstChild).toHaveClass('bottom-5', 'left-5')

    vi.advanceTimersByTime(60000)
    expect(onDismiss).not.toHaveBeenCalled()
  })
})
