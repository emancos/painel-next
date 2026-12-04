import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const verifyPanelTokenMock = vi.fn()
const getCurrentUserMock = vi.fn()
const checkRateLimitMock = vi.fn()
const publishAttendantEventMock = vi.fn()
const dbReturningMock = vi.fn()

vi.mock('@/lib/auth', () => ({
  verifyPanelToken: (...args: any[]) => verifyPanelTokenMock(...args),
  getCurrentUser: (...args: any[]) => getCurrentUserMock(...args),
}))

vi.mock('@/lib/rateLimit', () => ({
  checkRateLimit: (...args: any[]) => checkRateLimitMock(...args),
}))

vi.mock('@/lib/redis', () => ({
  publishAttendantEvent: (...args: any[]) => publishAttendantEventMock(...args),
}))

vi.mock('@/lib/db', () => ({
  db: {
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(() => ({
          returning: (...args: any[]) => dbReturningMock(...args),
        })),
      })),
    })),
  },
}))

import { POST } from '../panel/ticket-status/route'

const UNIT_ID = '11111111-1111-4111-8111-111111111111'
const TICKET_ID = '22222222-2222-4222-8222-222222222222'

function makePost(body: any, headers?: Record<string, string>) {
  return new NextRequest('http://localhost:3000/api/panel/ticket-status', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(headers || {}) },
    body: JSON.stringify(body),
  })
}

describe('POST /api/panel/ticket-status', () => {
  beforeEach(() => {
    verifyPanelTokenMock.mockReset()
    getCurrentUserMock.mockReset()
    checkRateLimitMock.mockReset()
    publishAttendantEventMock.mockReset()
    dbReturningMock.mockReset()

    checkRateLimitMock.mockResolvedValue({ allowed: true, remaining: 100, retryAfterSeconds: 60 })
    publishAttendantEventMock.mockResolvedValue(undefined)
  })

  it('retorna 400 para parâmetros ausentes, UUID inválido ou status inválido', async () => {
    expect((await POST(makePost({}))).status).toBe(400)
    expect((await POST(makePost({ unitId: 'bad', ticketId: TICKET_ID, status: 'PLAYING' }))).status).toBe(400)
    expect((await POST(makePost({ unitId: UNIT_ID, ticketId: TICKET_ID, status: 'INVALID' }))).status).toBe(400)
  })

  it('retorna 401 sem panelToken válido e sem sessão autenticada', async () => {
    verifyPanelTokenMock.mockResolvedValueOnce({ valid: false })
    getCurrentUserMock.mockResolvedValueOnce(null)

    const res = await POST(makePost({ unitId: UNIT_ID, ticketId: TICKET_ID, status: 'PLAYING' }))
    expect(res.status).toBe(401)
  })

  it('retorna 429 quando rate limit é excedido', async () => {
    verifyPanelTokenMock.mockResolvedValueOnce({ valid: true, unitId: UNIT_ID })
    checkRateLimitMock.mockResolvedValueOnce({ allowed: false, remaining: 0, retryAfterSeconds: 30 })

    const res = await POST(makePost({ unitId: UNIT_ID, ticketId: TICKET_ID, status: 'PLAYING' }, { 'x-panel-token': 'ok' }))
    expect(res.status).toBe(429)
  })

  it('retorna 404 se o ticket não existir ou não estiver em CALLED na unidade', async () => {
    verifyPanelTokenMock.mockResolvedValueOnce({ valid: true, unitId: UNIT_ID })
    dbReturningMock.mockResolvedValueOnce([])

    const res = await POST(makePost({ unitId: UNIT_ID, ticketId: TICKET_ID, status: 'PLAYING' }, { 'x-panel-token': 'ok' }))
    expect(res.status).toBe(404)
  })

  it('atualiza status e publica evento apenas no canal attendants com token válido', async () => {
    verifyPanelTokenMock.mockResolvedValueOnce({ valid: true, unitId: UNIT_ID })
    dbReturningMock.mockResolvedValueOnce([{ id: TICKET_ID }])

    const res = await POST(
      makePost({ unitId: UNIT_ID, ticketId: TICKET_ID, status: 'PLAYED', queueLength: 2 }, { 'x-panel-token': 'ok' })
    )
    expect(res.status).toBe(200)
    expect(publishAttendantEventMock).toHaveBeenCalledWith(
      UNIT_ID,
      expect.objectContaining({ type: 'TICKET_PLAYED' })
    )
  })
})
