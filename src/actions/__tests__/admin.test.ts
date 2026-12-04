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

const insertReturningMock = vi.fn()
const updateReturningMock = vi.fn()
const deleteReturningMock = vi.fn()

vi.mock('@/lib/db', () => ({
  db: {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        orderBy: vi.fn(async () => []),
        where: vi.fn(() => ({
          limit: vi.fn(async () => []),
          orderBy: vi.fn(async () => []),
        })),
      })),
    })),
    insert: vi.fn(() => ({
      values: vi.fn(() => ({
        returning: (...args: any[]) => insertReturningMock(...args),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(() => ({
          returning: (...args: any[]) => updateReturningMock(...args),
        })),
      })),
    })),
    delete: vi.fn(() => ({
      where: vi.fn(() => ({
        returning: (...args: any[]) => deleteReturningMock(...args),
      })),
    })),
  },
}))

import {
  getUnitsList,
  createUser,
  updateUser,
  deleteUser,
  anonymizeHistoricalPii,
} from '../admin'

describe('actions/admin', () => {
  beforeEach(() => {
    requireAuthMock.mockReset()
    insertReturningMock.mockReset()
    updateReturningMock.mockReset()
    deleteReturningMock.mockReset()
    requireAuthMock.mockResolvedValue({ id: 'admin-1', name: 'Admin', email: 'a@b.com', role: 'ADMIN' })
  })

  it('bloqueia acesso quando requireAuth(["ADMIN"]) falha', async () => {
    requireAuthMock.mockRejectedValueOnce(new Error('Acesso negado.'))
    await expect(getUnitsList()).rejects.toThrow(/Acesso negado/)
    expect(requireAuthMock).toHaveBeenCalledWith(['ADMIN'])
  })

  it('valida dados com Zod em createUser e updateUser (e-mail e senha >= 8 chars)', async () => {
    await expect(
      createUser({ name: 'Op', email: 'email-invalido', password: '123', role: 'ATTENDANT' })
    ).rejects.toThrow()

    await expect(
      updateUser('user-2', { name: 'Op', email: 'op@test.com', role: 'ATTENDANT', password: 'curta' })
    ).rejects.toThrow(/8 caracteres/)
  })

  it('bloqueia autoexclusão da conta administrativa em uso', async () => {
    await expect(deleteUser('admin-1')).rejects.toThrow(/própria conta/)
  })

  it('anonymizeHistoricalPii retorna a contagem de registros anonimizados', async () => {
    updateReturningMock.mockResolvedValueOnce([{ id: 'h1' }, { id: 'h2' }])
    const res = await anonymizeHistoricalPii({ retentionDays: 90 })
    expect(res.success).toBe(true)
    expect(res.anonymizedCount).toBe(2)
    expect(requireAuthMock).toHaveBeenCalledWith(['ADMIN'])
  })
})
