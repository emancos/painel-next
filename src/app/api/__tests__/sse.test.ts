import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const getCurrentUserMock = vi.fn()
const subscribeMock = vi.fn()
const onMock = vi.fn()

vi.mock('@/lib/auth', () => ({
  getCurrentUser: (...args: any[]) => getCurrentUserMock(...args),
}))

vi.mock('@/lib/redis', () => ({
  createRedisSubscriber: () => ({
    subscribe: subscribeMock,
    on: onMock,
    unsubscribe: vi.fn().mockResolvedValue(undefined),
    quit: vi.fn().mockResolvedValue(undefined),
  }),
}))

import { GET } from '../realtime/sse/route'

const UNIT_ID = '11111111-1111-4111-8111-111111111111'

describe('GET /api/realtime/sse', () => {
  beforeEach(() => {
    getCurrentUserMock.mockReset()
    subscribeMock.mockReset()
    onMock.mockReset()
  })

  it('retorna 400 para unitId inválido ou escopo desconhecido', async () => {
    expect((await GET(new NextRequest('http://localhost:3000/api/realtime/sse'))).status).toBe(400)
    expect((await GET(new NextRequest(`http://localhost:3000/api/realtime/sse?unitId=${UNIT_ID}&scope=admin`))).status).toBe(400)
  })

  it('retorna 401/403 em scope=attendant sem sessão ou com perfil TRIAGE', async () => {
    getCurrentUserMock.mockResolvedValueOnce(null)
    const unauth = await GET(new NextRequest(`http://localhost:3000/api/realtime/sse?unitId=${UNIT_ID}&scope=attendant`))
    expect(unauth.status).toBe(401)

    getCurrentUserMock.mockResolvedValueOnce({ id: 'u1', role: 'TRIAGE' })
    const forbidden = await GET(new NextRequest(`http://localhost:3000/api/realtime/sse?unitId=${UNIT_ID}&scope=attendant`))
    expect(forbidden.status).toBe(403)
  })

  it('abre stream SSE público para scope=panel no canal unit:<id>:panel', async () => {
    const res = await GET(new NextRequest(`http://localhost:3000/api/realtime/sse?unitId=${UNIT_ID}`))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/event-stream')
    expect(subscribeMock).toHaveBeenCalledWith(`unit:${UNIT_ID}:panel`, expect.any(Function))
    await res.body?.cancel()
  })

  it('abre stream SSE autenticado para scope=attendant no canal unit:<id>:attendants', async () => {
    getCurrentUserMock.mockResolvedValueOnce({ id: 'u2', role: 'ATTENDANT' })
    const res = await GET(new NextRequest(`http://localhost:3000/api/realtime/sse?unitId=${UNIT_ID}&scope=attendant`))
    expect(res.status).toBe(200)
    expect(subscribeMock).toHaveBeenCalledWith(`unit:${UNIT_ID}:attendants`, expect.any(Function))
    await res.body?.cancel()
  })
})
