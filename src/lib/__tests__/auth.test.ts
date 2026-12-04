import { describe, it, expect, vi, beforeEach } from 'vitest'
import bcrypt from 'bcryptjs'

const cookieMap = new Map<string, string>()
const cookieStoreMock = {
  get: vi.fn((name: string) => (cookieMap.has(name) ? { value: cookieMap.get(name)! } : undefined)),
  set: vi.fn((name: string, value: string) => {
    cookieMap.set(name, value)
  }),
  delete: vi.fn((name: string) => {
    cookieMap.delete(name)
  }),
}

const headersMock = {
  get: vi.fn(() => '127.0.0.1'),
}

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => cookieStoreMock),
  headers: vi.fn(async () => headersMock),
}))

const dbSelectResult: { value: any[] } = { value: [] }
vi.mock('../db', () => ({
  db: {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(async () => dbSelectResult.value),
        })),
      })),
    })),
  },
}))

const checkRateLimitMock = vi.fn()
const resetRateLimitMock = vi.fn()
vi.mock('../rateLimit', () => ({
  checkRateLimit: (...args: any[]) => checkRateLimitMock(...args),
  resetRateLimit: (...args: any[]) => resetRateLimitMock(...args),
}))

import {
  createSession,
  getCurrentUser,
  requireAuth,
  createPanelToken,
  verifyPanelToken,
  authenticateUser,
  logoutUser,
} from '../auth'

describe('auth', () => {
  beforeEach(() => {
    cookieMap.clear()
    dbSelectResult.value = []
    checkRateLimitMock.mockReset()
    resetRateLimitMock.mockReset()
    checkRateLimitMock.mockResolvedValue({ allowed: true, remaining: 5, retryAfterSeconds: 60 })
    resetRateLimitMock.mockResolvedValue(undefined)
  })

  it('emite e valida panelToken com verificação estrita de unitId', async () => {
    const unitId = '11111111-1111-4111-8111-111111111111'
    const token = await createPanelToken(unitId)

    expect(await verifyPanelToken(token, unitId)).toEqual({ valid: true, unitId })
    expect(await verifyPanelToken(token, '22222222-2222-4222-8222-222222222222')).toEqual({ valid: false })
    expect(await verifyPanelToken('token-invalido')).toEqual({ valid: false })
    expect(await verifyPanelToken(null)).toEqual({ valid: false })
  })

  it('revoga sessão imediatamente se usuário for desativado ou trocar a senha', async () => {
    const originalHash = await bcrypt.hash('SenhaForte@123', 4)
    const user = {
      id: 'user-1',
      name: 'Admin',
      email: 'admin@test.com',
      role: 'ADMIN',
      avatarUrl: null,
    }

    await createSession(user, originalHash)

    // Conta ativa com mesma senha -> válida
    dbSelectResult.value = [{ ...user, active: true, passwordHash: originalHash }]
    expect(await getCurrentUser()).toEqual(user)

    // Conta desativada -> revogada
    dbSelectResult.value = [{ ...user, active: false, passwordHash: originalHash }]
    expect(await getCurrentUser()).toBeNull()

    // Senha alterada -> pwdSig diverge -> revogada
    const newHash = await bcrypt.hash('NovaSenha@456', 4)
    dbSelectResult.value = [{ ...user, active: true, passwordHash: newHash }]
    expect(await getCurrentUser()).toBeNull()
  })

  it('requireAuth aplica RBAC e rejeita sessões ausentes ou sem permissão', async () => {
    await expect(requireAuth(['ADMIN'])).rejects.toThrow(/Não autorizado/)

    const hash = await bcrypt.hash('Senha@123', 4)
    const attendant = { id: 'u2', name: 'Op', email: 'op@test.com', role: 'ATTENDANT', avatarUrl: null }
    await createSession(attendant, hash)
    dbSelectResult.value = [{ ...attendant, active: true, passwordHash: hash }]

    await expect(requireAuth(['ADMIN'])).rejects.toThrow(/Acesso negado/)
    expect(await requireAuth(['ADMIN', 'ATTENDANT'])).toEqual(attendant)
  })

  it('authenticateUser bloqueia excesso de tentativas e retorna mensagem genérica contra enumeração', async () => {
    checkRateLimitMock.mockResolvedValueOnce({ allowed: false, remaining: 0, retryAfterSeconds: 120 })
    checkRateLimitMock.mockResolvedValueOnce({ allowed: true, remaining: 4, retryAfterSeconds: 120 })
    const rateLimited = await authenticateUser('a@b.com', '123')
    expect(rateLimited.success).toBe(false)
    if (!rateLimited.success) expect(rateLimited.message).toMatch(/Muitas tentativas/)

    // Usuário inexistente -> mensagem genérica
    dbSelectResult.value = []
    const notFound = await authenticateUser('naoexiste@b.com', '123')
    expect(notFound).toEqual({ success: false, message: 'E-mail ou senha inválidos.' })

    // Senha incorreta -> mesma mensagem genérica
    const hash = await bcrypt.hash('Correta@123', 4)
    dbSelectResult.value = [{ id: 'u1', name: 'Teste', email: 'ok@b.com', role: 'ADMIN', active: true, passwordHash: hash }]
    const wrongPwd = await authenticateUser('ok@b.com', 'errada')
    expect(wrongPwd).toEqual({ success: false, message: 'E-mail ou senha inválidos.' })

    // Senha correta -> autentica e cria cookie
    const ok = await authenticateUser('ok@b.com', 'Correta@123')
    expect(ok.success).toBe(true)
    expect(resetRateLimitMock).toHaveBeenCalledWith('login:email:ok@b.com')

    await logoutUser()
    expect(cookieMap.size).toBe(0)
  })
})
