import { describe, it, expect, vi, beforeEach } from 'vitest'
import bcrypt from 'bcryptjs'

const getCurrentUserMock = vi.fn()
const updateUserSessionMock = vi.fn()
const unlinkMock = vi.fn()

vi.mock('@/lib/auth', () => ({
  getCurrentUser: (...args: any[]) => getCurrentUserMock(...args),
  updateUserSession: (...args: any[]) => updateUserSessionMock(...args),
}))

vi.mock('fs/promises', () => ({
  unlink: (...args: any[]) => unlinkMock(...args),
}))

const dbSelectQueue: any[][] = []
const dbUpdateWhereMock = vi.fn().mockResolvedValue(undefined)

vi.mock('@/lib/db', () => ({
  db: {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(async () => dbSelectQueue.shift() ?? []),
        })),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: (...args: any[]) => dbUpdateWhereMock(...args),
      })),
    })),
  },
}))

import { updateUserName, changeUserPassword, removeUserAvatar } from '../profile'

describe('actions/profile', () => {
  beforeEach(() => {
    getCurrentUserMock.mockReset()
    updateUserSessionMock.mockReset().mockResolvedValue(null)
    unlinkMock.mockReset().mockResolvedValue(undefined)
    dbSelectQueue.length = 0
    dbUpdateWhereMock.mockReset().mockResolvedValue(undefined)
  })

  it('rejeita atualização de nome sem sessão ou nome curto (< 2 chars)', async () => {
    getCurrentUserMock.mockResolvedValueOnce(null)
    expect((await updateUserName('João')).success).toBe(false)

    getCurrentUserMock.mockResolvedValueOnce({ id: 'u1', name: 'A', email: 'a@b.com', role: 'ATTENDANT' })
    expect((await updateUserName('J')).success).toBe(false)
  })

  it('exige senha mínima de 8 caracteres e renova sessão após alteração válida', async () => {
    const user = { id: 'u1', name: 'Op', email: 'op@b.com', role: 'ATTENDANT' }
    getCurrentUserMock.mockResolvedValue(user)

    const shortRes = await changeUserPassword({
      currentPassword: 'old',
      newPassword: '1234567',
      confirmPassword: '1234567',
    })
    expect(shortRes.success).toBe(false)
    expect(shortRes.message).toMatch(/8 caracteres/)

    const oldHash = await bcrypt.hash('SenhaAtual@1', 4)
    dbSelectQueue.push([{ passwordHash: oldHash }])

    const okRes = await changeUserPassword({
      currentPassword: 'SenhaAtual@1',
      newPassword: 'NovaSenha@2026',
      confirmPassword: 'NovaSenha@2026',
    })
    expect(okRes.success).toBe(true)
    expect(updateUserSessionMock).toHaveBeenCalledWith({}, expect.stringMatching(/^\$2[ab]\$/))
  })

  it('usa path.basename ao remover avatar local evitando path traversal', async () => {
    getCurrentUserMock.mockResolvedValueOnce({ id: 'u1', name: 'Op', email: 'op@b.com', role: 'ATTENDANT' })
    dbSelectQueue.push([{ avatarUrl: '/avatars/../../.env' }])

    const res = await removeUserAvatar()
    expect(res.success).toBe(true)
    expect(unlinkMock).toHaveBeenCalledWith(expect.stringMatching(/public[/\\]avatars[/\\]\.env$/))
  })
})
