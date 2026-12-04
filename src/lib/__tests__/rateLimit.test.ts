import { describe, it, expect, vi, beforeEach } from 'vitest'

const incrMock = vi.fn()
const expireMock = vi.fn()
const ttlMock = vi.fn()
const delMock = vi.fn()

vi.mock('../redis', () => ({
  getRedisClient: () => ({
    incr: incrMock,
    expire: expireMock,
    ttl: ttlMock,
    del: delMock,
  }),
}))

import { checkRateLimit, resetRateLimit } from '../rateLimit'

describe('rateLimit', () => {
  beforeEach(() => {
    incrMock.mockReset()
    expireMock.mockReset()
    ttlMock.mockReset()
    delMock.mockReset()
  })

  it('permite dentro do limite e bloqueia ao exceder usando Redis', async () => {
    incrMock.mockResolvedValueOnce(1)
    expireMock.mockResolvedValueOnce(1)
    ttlMock.mockResolvedValueOnce(60)

    const first = await checkRateLimit({ key: 'test:redis:1', maxAttempts: 2, windowSeconds: 60 })
    expect(first).toEqual({ allowed: true, remaining: 1, retryAfterSeconds: 60 })
    expect(expireMock).toHaveBeenCalledWith('rl:test:redis:1', 60)

    incrMock.mockResolvedValueOnce(3)
    ttlMock.mockResolvedValueOnce(45)
    const blocked = await checkRateLimit({ key: 'test:redis:1', maxAttempts: 2, windowSeconds: 60 })
    expect(blocked).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 45 })
  })

  it('usa fallback em memória quando Redis lança erro', async () => {
    incrMock.mockRejectedValue(new Error('Redis offline'))
    const key = `test:mem:${Date.now()}`

    const r1 = await checkRateLimit({ key, maxAttempts: 2, windowSeconds: 60 })
    const r2 = await checkRateLimit({ key, maxAttempts: 2, windowSeconds: 60 })
    const r3 = await checkRateLimit({ key, maxAttempts: 2, windowSeconds: 60 })

    expect(r1.allowed).toBe(true)
    expect(r2.allowed).toBe(true)
    expect(r3.allowed).toBe(false)
    expect(r3.remaining).toBe(0)

    await resetRateLimit(key)
    const rAfterReset = await checkRateLimit({ key, maxAttempts: 2, windowSeconds: 60 })
    expect(rAfterReset.allowed).toBe(true)
  })
})
