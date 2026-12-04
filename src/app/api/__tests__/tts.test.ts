import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { EventEmitter } from 'events'

const verifyPanelTokenMock = vi.fn()
const getCurrentUserMock = vi.fn()
const checkRateLimitMock = vi.fn()

vi.mock('@/lib/auth', () => ({
  verifyPanelToken: (...args: any[]) => verifyPanelTokenMock(...args),
  getCurrentUser: (...args: any[]) => getCurrentUserMock(...args),
}))

vi.mock('@/lib/rateLimit', () => ({
  checkRateLimit: (...args: any[]) => checkRateLimitMock(...args),
}))

vi.mock('msedge-tts', () => ({
  OUTPUT_FORMAT: { AUDIO_24KHZ_96KBITRATE_MONO_MP3: 'audio-24khz-96kbitrate-mono-mp3' },
  MsEdgeTTS: class MockMsEdgeTTS {
    setMetadata = vi.fn().mockResolvedValue(undefined)
    toStream = vi.fn(() => {
      const emitter = new EventEmitter()
      setTimeout(() => {
        emitter.emit('data', Buffer.from('fake-mp3-audio-bytes-1234567890'))
        emitter.emit('end')
      }, 0)
      return { audioStream: emitter }
    })
  },
}))

import { GET, POST } from '../tts/route'

describe('/api/tts', () => {
  beforeEach(() => {
    verifyPanelTokenMock.mockReset()
    getCurrentUserMock.mockReset()
    checkRateLimitMock.mockReset()
    checkRateLimitMock.mockResolvedValue({ allowed: true, remaining: 50, retryAfterSeconds: 60 })
  })

  it('bloqueia GET com 405 Method Not Allowed (proteção de PII em URL/cache)', async () => {
    const res = await GET()
    expect(res.status).toBe(405)
    expect(res.headers.get('allow')).toBe('POST')
  })

  it('retorna 401 no POST sem panelToken válido e sem sessão', async () => {
    verifyPanelTokenMock.mockResolvedValueOnce({ valid: false })
    getCurrentUserMock.mockResolvedValueOnce(null)

    const req = new NextRequest('http://localhost:3000/api/tts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Senha A 001' }),
    })
    expect((await POST(req)).status).toBe(401)
  })

  it('retorna 400 para texto vazio ou acima de 300 caracteres', async () => {
    verifyPanelTokenMock.mockResolvedValue({ valid: true, unitId: 'u1' })

    const emptyReq = new NextRequest('http://localhost:3000/api/tts', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-panel-token': 'tok' },
      body: JSON.stringify({ text: '   ' }),
    })
    expect((await POST(emptyReq)).status).toBe(400)

    const longReq = new NextRequest('http://localhost:3000/api/tts', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-panel-token': 'tok' },
      body: JSON.stringify({ text: 'A'.repeat(301) }),
    })
    expect((await POST(longReq)).status).toBe(400)
  })

  it('retorna 429 quando rate limit é excedido', async () => {
    verifyPanelTokenMock.mockResolvedValueOnce({ valid: true, unitId: 'u1' })
    checkRateLimitMock.mockResolvedValueOnce({ allowed: false, remaining: 0, retryAfterSeconds: 60 })

    const req = new NextRequest('http://localhost:3000/api/tts', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-panel-token': 'tok' },
      body: JSON.stringify({ text: 'Senha A 001' }),
    })
    expect((await POST(req)).status).toBe(429)
  })

  it('sintetiza áudio MP3 com cabeçalhos privados e nosniff para token válido', async () => {
    verifyPanelTokenMock.mockResolvedValueOnce({ valid: true, unitId: 'u1' })

    const req = new NextRequest('http://localhost:3000/api/tts', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-panel-token': 'tok' },
      body: JSON.stringify({ text: 'Senha P 001, Guichê 02', rate: '+10%', pitch: '+0Hz' }),
    })
    const res = await POST(req)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('audio/mpeg')
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })
})
