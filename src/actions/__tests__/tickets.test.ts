import { describe, it, expect, vi, beforeEach } from 'vitest'

const requireAuthMock = vi.fn()
const publishPanelEventMock = vi.fn()
const publishAttendantEventMock = vi.fn()

vi.mock('@/lib/auth', () => ({
  requireAuth: (...args: any[]) => requireAuthMock(...args),
}))

vi.mock('@/lib/redis', () => ({
  publishPanelEvent: (...args: any[]) => publishPanelEventMock(...args),
  publishAttendantEvent: (...args: any[]) => publishAttendantEventMock(...args),
}))

const selectResponses: any[][] = []

function createSelectChain() {
  const chain: any = {
    from: vi.fn(() => chain),
    innerJoin: vi.fn(() => chain),
    leftJoin: vi.fn(() => chain),
    where: vi.fn(() => chain),
    orderBy: vi.fn(() => chain),
    limit: vi.fn(() => Promise.resolve(selectResponses.shift() ?? [])),
    then: (resolve: any, reject: any) => Promise.resolve(selectResponses.shift() ?? []).then(resolve, reject),
  }
  return chain
}

vi.mock('@/lib/db', () => ({
  db: {
    select: vi.fn(() => createSelectChain()),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(() => ({
          returning: vi.fn(async () => []),
        })),
      })),
    })),
    insert: vi.fn(() => ({
      values: vi.fn(() => ({
        returning: vi.fn(async () => []),
      })),
    })),
    delete: vi.fn(() => ({
      where: vi.fn(async () => undefined),
    })),
  },
}))

import {
  getPublicUnitBranding,
  getAttendedTicketsHistory,
  startAttendance,
  cancelIssuedTicket,
} from '../tickets'

describe('actions/tickets', () => {
  beforeEach(() => {
    requireAuthMock.mockReset()
    publishPanelEventMock.mockReset().mockResolvedValue(undefined)
    publishAttendantEventMock.mockReset().mockResolvedValue(undefined)
    selectResponses.length = 0
  })

  it('getPublicUnitBranding retorna apenas identidade visual pública e contagem de espera', async () => {
    selectResponses.push([{ id: 'u1', name: 'Matriz', subtitle: 'Central', logoUrl: '/logos/a.png' }])
    selectResponses.push([{ count: 4 }])

    const res = await getPublicUnitBranding('u1')
    expect(res).toEqual({
      unit: { id: 'u1', name: 'Matriz', subtitle: 'Central', logoUrl: '/logos/a.png' },
      waitingCount: 4,
    })
    expect(requireAuthMock).not.toHaveBeenCalled()
  })

  it('startAttendance impede que um atendente inicie senha pertencente a outro operador', async () => {
    requireAuthMock.mockResolvedValueOnce({ id: 'op-1', name: 'Op 1', email: 'op1@t.com', role: 'ATTENDANT' })
    selectResponses.push([{ id: 't1', userId: 'op-2' }])

    await expect(startAttendance('t1')).rejects.toThrow(/outro operador/)
  })

  it('cancelIssuedTicket exige justificativa mínima de 8 caracteres', async () => {
    requireAuthMock.mockResolvedValueOnce({ id: 'tr-1', name: 'Triagem', email: 'tr@t.com', role: 'TRIAGE' })
    const res = await cancelIssuedTicket({ ticketId: 't1', unitId: 'u1', reason: 'curto' })
    expect(res.success).toBe(false)
    expect(res.message).toMatch(/8 caracteres/)
  })

  it('getAttendedTicketsHistory filtra por observação, motivo de redirecionamento e sem distinção de acentos', async () => {
    requireAuthMock.mockResolvedValue({ id: 'op-1', name: 'Op 1', email: 'op1@t.com', role: 'ATTENDANT' })

    const historyRows = [
      {
        id: 'h1',
        formattedTicket: 'A001',
        customerName: 'João Silva',
        attendantName: 'Maria',
        serviceName: 'Geral',
        metadata: { observation: 'Encaminhado para regulação de exames' },
      },
      {
        id: 'h2',
        formattedTicket: 'P002',
        customerName: 'Carla Souza',
        attendantName: 'Pedro',
        serviceName: 'Prioritário',
        metadata: { redirectReason: 'Documentação incompleta' },
      },
    ]

    // Busca por observação sem acento ("regulacao")
    selectResponses.push([{ timezone: 'America/Sao_Paulo' }])
    selectResponses.push(historyRows)
    const byObs = await getAttendedTicketsHistory({ unitId: 'u1', date: '2026-12-04', searchQuery: 'regulacao' })
    expect(byObs).toHaveLength(1)
    expect(byObs[0].id).toBe('h1')

    // Busca por motivo de redirecionamento ("documentacao")
    selectResponses.push([{ timezone: 'America/Sao_Paulo' }])
    selectResponses.push(historyRows)
    const byRedirect = await getAttendedTicketsHistory({ unitId: 'u1', date: '2026-12-04', searchQuery: 'documentacao' })
    expect(byRedirect).toHaveLength(1)
    expect(byRedirect[0].id).toBe('h2')
  })
})
