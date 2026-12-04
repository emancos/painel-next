import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const getPanelInitialDataMock = vi.fn()
const createPanelTokenMock = vi.fn()

vi.mock('@/actions/tickets', () => ({
  getPanelInitialData: (...args: any[]) => getPanelInitialDataMock(...args),
}))

vi.mock('@/lib/auth', () => ({
  createPanelToken: (...args: any[]) => createPanelTokenMock(...args),
}))

import { GET } from '../panel-init/route'

describe('GET /api/panel-init', () => {
  beforeEach(() => {
    getPanelInitialDataMock.mockReset()
    createPanelTokenMock.mockReset()
  })

  it('retorna 400 quando unitId está ausente ou não é UUID válido', async () => {
    const resMissing = await GET(new NextRequest('http://localhost:3000/api/panel-init'))
    expect(resMissing.status).toBe(400)

    const resInvalid = await GET(new NextRequest('http://localhost:3000/api/panel-init?unitId=invalido'))
    expect(resInvalid.status).toBe(400)
  })

  it('retorna dados do painel com panelToken assinado e Cache-Control no-store', async () => {
    const unitId = '11111111-1111-4111-8111-111111111111'
    getPanelInitialDataMock.mockResolvedValueOnce({
      unit: { id: unitId, name: 'Matriz', code: 'MATRIZ' },
      allServices: [],
      currentTicket: null,
      history: [],
    })
    createPanelTokenMock.mockResolvedValueOnce('signed-panel-token')

    const res = await GET(new NextRequest(`http://localhost:3000/api/panel-init?unitId=${unitId}`))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toContain('no-store')

    const body = await res.json()
    expect(body.panelToken).toBe('signed-panel-token')
    expect(body.unit.id).toBe(unitId)
  })
})
