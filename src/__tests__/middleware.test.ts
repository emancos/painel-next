import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'
import { SignJWT } from 'jose'
import { middleware } from '../middleware'
import { getJwtSecret, SESSION_COOKIE_NAME } from '../lib/jwt-secret'

async function makeSessionToken(role: string) {
  return new SignJWT({
    id: 'user-1',
    name: 'Tester',
    email: 'tester@example.com',
    role,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(getJwtSecret())
}

function makeRequest(path: string, cookieToken?: string) {
  const headers = new Headers()
  if (cookieToken) {
    headers.set('cookie', `${SESSION_COOKIE_NAME}=${cookieToken}`)
  }
  return new NextRequest(`http://localhost:3000${path}`, { headers })
}

describe('middleware', () => {
  it('redireciona visitantes não autenticados para /login em rotas protegidas', async () => {
    for (const route of ['/triagem', '/atendimento', '/admin', '/perfil', '/painel/11111111-1111-4111-8111-111111111111/config']) {
      const res = await middleware(makeRequest(route))
      expect(res.status).toBe(307)
      const location = res.headers.get('location') || ''
      expect(location).toContain('/login?redirect=')
    }
  })

  it('permite acesso público ao painel kiosk (/painel/:unitId)', async () => {
    const res = await middleware(makeRequest('/painel/11111111-1111-4111-8111-111111111111'))
    expect(res.status).toBe(200)
  })

  it('bloqueia perfil TRIAGE em /atendimento, /admin e /', async () => {
    const token = await makeSessionToken('TRIAGE')

    for (const route of ['/atendimento', '/admin', '/']) {
      const res = await middleware(makeRequest(route, token))
      expect(res.status).toBe(307)
      expect(res.headers.get('location')).toBe('http://localhost:3000/triagem')
    }

    const allowed = await middleware(makeRequest('/triagem', token))
    expect(allowed.status).toBe(200)
  })

  it('bloqueia perfil ATTENDANT em /admin e permite /atendimento e /perfil', async () => {
    const token = await makeSessionToken('ATTENDANT')

    const adminRes = await middleware(makeRequest('/admin', token))
    expect(adminRes.status).toBe(307)
    expect(adminRes.headers.get('location')).toBe('http://localhost:3000/atendimento')

    expect((await middleware(makeRequest('/atendimento', token))).status).toBe(200)
    expect((await middleware(makeRequest('/perfil', token))).status).toBe(200)
  })

  it('permite acesso total ao perfil ADMIN', async () => {
    const token = await makeSessionToken('ADMIN')
    expect((await middleware(makeRequest('/admin', token))).status).toBe(200)
    expect((await middleware(makeRequest('/atendimento', token))).status).toBe(200)
    expect((await middleware(makeRequest('/triagem', token))).status).toBe(200)
    expect((await middleware(makeRequest('/painel/11111111-1111-4111-8111-111111111111/config', token))).status).toBe(200)
  })
})
