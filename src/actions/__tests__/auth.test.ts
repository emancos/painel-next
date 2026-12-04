import { describe, it, expect, vi, beforeEach } from 'vitest'

const authenticateUserMock = vi.fn()
const logoutUserMock = vi.fn()
const getCurrentUserMock = vi.fn()

vi.mock('@/lib/auth', () => ({
  authenticateUser: (...args: any[]) => authenticateUserMock(...args),
  logoutUser: (...args: any[]) => logoutUserMock(...args),
  getCurrentUser: (...args: any[]) => getCurrentUserMock(...args),
}))

import { loginAction, logoutAction, getSessionAction } from '../auth'

describe('actions/auth', () => {
  beforeEach(() => {
    authenticateUserMock.mockReset()
    logoutUserMock.mockReset()
    getCurrentUserMock.mockReset()
  })

  it('valida campos obrigatórios em loginAction', async () => {
    const fd = new FormData()
    const res = await loginAction(fd)
    expect(res).toEqual({ success: false, message: 'Preencha o e-mail e a senha.' })
    expect(authenticateUserMock).not.toHaveBeenCalled()
  })

  it('delega loginAction, logoutAction e getSessionAction para lib/auth', async () => {
    const user = { id: 'u1', name: 'Admin', email: 'a@b.com', role: 'ADMIN' }
    authenticateUserMock.mockResolvedValueOnce({ success: true, user })
    logoutUserMock.mockResolvedValueOnce({ success: true })
    getCurrentUserMock.mockResolvedValueOnce(user)

    const fd = new FormData()
    fd.append('email', 'a@b.com')
    fd.append('password', 'Senha@123')

    expect(await loginAction(fd)).toEqual({ success: true, user })
    expect(authenticateUserMock).toHaveBeenCalledWith('a@b.com', 'Senha@123')
    expect(await logoutAction()).toEqual({ success: true })
    expect(await getSessionAction()).toEqual(user)
  })
})
