import { describe, it, expect, vi, beforeEach } from 'vitest'

const publishMock = vi.fn()

vi.mock('ioredis', () => {
  return {
    default: class MockRedis {
      on = vi.fn()
      publish = publishMock
    },
  }
})

import { buildRedisOptions, publishPanelEvent, publishAttendantEvent } from '../redis'

describe('redis', () => {
  beforeEach(() => {
    publishMock.mockReset()
    publishMock.mockResolvedValue(1)
  })

  describe('buildRedisOptions', () => {
    it('aplica REDIS_PASSWORD quando REDIS_URL não possui senha embutida', () => {
      const opts = buildRedisOptions({ lazyConnect: true }, 'redis://redis:6379', 'minha_senha_123')
      expect(opts).toEqual({ lazyConnect: true, password: 'minha_senha_123' })
    })

    it('preserva a senha embutida na REDIS_URL sem sobrescrever', () => {
      const opts = buildRedisOptions({}, 'redis://:url_pwd@redis:6379', 'env_pwd')
      expect(opts.password).toBeUndefined()
    })

    it('não injeta password quando REDIS_PASSWORD está vazia ou ausente', () => {
      expect(buildRedisOptions({}, 'redis://redis:6379', '')).toEqual({})
      expect(buildRedisOptions({}, 'redis://redis:6379', undefined)).toEqual({})
    })
  })

  describe('publish helpers', () => {
    it('publica eventos no canal público do painel e no canal restrito de atendentes', async () => {
      const event = {
        type: 'TICKET_CALLED' as const,
        timestamp: '2026-12-04T12:00:00.000Z',
        payload: { id: 't1' },
      }

      await publishPanelEvent('unit-1', event)
      expect(publishMock).toHaveBeenCalledWith('unit:unit-1:panel', JSON.stringify(event))

      await publishAttendantEvent('unit-1', event)
      expect(publishMock).toHaveBeenCalledWith('unit:unit-1:attendants', JSON.stringify(event))
    })
  })
})
