import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const getCurrentUserMock = vi.fn()
const updateUserSessionMock = vi.fn()
const writeFileMock = vi.fn()
const mkdirMock = vi.fn()
const unlinkMock = vi.fn()
const readFileMock = vi.fn()
const statMock = vi.fn()

vi.mock('@/lib/auth', () => ({
  getCurrentUser: (...args: any[]) => getCurrentUserMock(...args),
  updateUserSession: (...args: any[]) => updateUserSessionMock(...args),
}))

vi.mock('fs/promises', () => ({
  writeFile: (...args: any[]) => writeFileMock(...args),
  mkdir: (...args: any[]) => mkdirMock(...args),
  unlink: (...args: any[]) => unlinkMock(...args),
  readFile: (...args: any[]) => readFileMock(...args),
  stat: (...args: any[]) => statMock(...args),
}))

vi.mock('@/lib/db', () => ({
  db: {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(async () => [{ avatarUrl: null }]),
        })),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(async () => undefined),
      })),
    })),
  },
}))

import { POST as uploadLogoPOST } from '../upload-logo/route'
import { POST as uploadAvatarPOST } from '../upload-avatar/route'
import { GET as getLogoGET } from '@/app/logos/[...path]/route'
import { GET as getAvatarGET } from '@/app/avatars/[...path]/route'

const VALID_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])

function makeUploadRequest(url: string, content: Uint8Array, fileName: string, mimeType: string) {
  const form = new FormData()
  form.append('file', new File([content as BlobPart], fileName, { type: mimeType }))
  return new NextRequest(url, { method: 'POST', body: form })
}

describe('Uploads e rotas de leitura de arquivos', () => {
  beforeEach(() => {
    getCurrentUserMock.mockReset()
    updateUserSessionMock.mockReset()
    writeFileMock.mockReset().mockResolvedValue(undefined)
    mkdirMock.mockReset().mockResolvedValue(undefined)
    unlinkMock.mockReset().mockResolvedValue(undefined)
    readFileMock.mockReset()
    statMock.mockReset()
  })

  describe('POST /api/upload-logo', () => {
    it('exige autenticação (401) e perfil ADMIN (403)', async () => {
      getCurrentUserMock.mockResolvedValueOnce(null)
      expect((await uploadLogoPOST(makeUploadRequest('http://localhost:3000/api/upload-logo', VALID_PNG, 'logo.png', 'image/png'))).status).toBe(401)

      getCurrentUserMock.mockResolvedValueOnce({ id: 'u1', role: 'ATTENDANT' })
      expect((await uploadLogoPOST(makeUploadRequest('http://localhost:3000/api/upload-logo', VALID_PNG, 'logo.png', 'image/png'))).status).toBe(403)
    })

    it('rejeita SVG mesmo com Content-Type forjado e aceita PNG válido para ADMIN', async () => {
      getCurrentUserMock.mockResolvedValue({ id: 'u1', role: 'ADMIN' })

      const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
      const svgRes = await uploadLogoPOST(makeUploadRequest('http://localhost:3000/api/upload-logo', svgBytes, 'evil.svg', 'image/png'))
      expect(svgRes.status).toBe(400)

      const okRes = await uploadLogoPOST(makeUploadRequest('http://localhost:3000/api/upload-logo', VALID_PNG, 'brasao.svg', 'image/png'))
      expect(okRes.status).toBe(200)
      const json = await okRes.json()
      expect(json.url).toMatch(/^\/logos\/logo_\d+_[a-f0-9]+\.png$/)
    })
  })

  describe('POST /api/upload-avatar', () => {
    it('exige login (401), rejeita SVG e aceita PNG válido', async () => {
      getCurrentUserMock.mockResolvedValueOnce(null)
      expect((await uploadAvatarPOST(makeUploadRequest('http://localhost:3000/api/upload-avatar', VALID_PNG, 'a.png', 'image/png'))).status).toBe(401)

      getCurrentUserMock.mockResolvedValue({ id: 'u-42', role: 'ATTENDANT' })
      const svgBytes = new TextEncoder().encode('<svg></svg>')
      expect((await uploadAvatarPOST(makeUploadRequest('http://localhost:3000/api/upload-avatar', svgBytes, 'a.svg', 'image/svg+xml'))).status).toBe(400)

      const okRes = await uploadAvatarPOST(makeUploadRequest('http://localhost:3000/api/upload-avatar', VALID_PNG, 'foto.png', 'image/png'))
      expect(okRes.status).toBe(200)
      expect(updateUserSessionMock).toHaveBeenCalled()
    })
  })

  describe('GET /logos/[...path] e /avatars/[...path]', () => {
    it('bloqueia path traversal e arquivos .svg', async () => {
      const trav = await getLogoGET(new NextRequest('http://localhost:3000/logos/..'), {
        params: Promise.resolve({ path: ['..', '..', '.env'] }),
      })
      expect(trav.status).toBe(403)

      statMock.mockResolvedValueOnce({ isFile: () => true })
      const svgRes = await getAvatarGET(new NextRequest('http://localhost:3000/avatars/evil.svg'), {
        params: Promise.resolve({ path: ['evil.svg'] }),
      })
      expect(svgRes.status).toBe(403)
    })

    it('serve PNG válido com X-Content-Type-Options: nosniff e CSP sandbox', async () => {
      statMock.mockResolvedValueOnce({ isFile: () => true })
      readFileMock.mockResolvedValueOnce(Buffer.from(VALID_PNG))

      const res = await getLogoGET(new NextRequest('http://localhost:3000/logos/brasao.png'), {
        params: Promise.resolve({ path: ['brasao.png'] }),
      })
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('image/png')
      expect(res.headers.get('x-content-type-options')).toBe('nosniff')
      expect(res.headers.get('content-security-policy')).toContain('sandbox')
    })
  })
})
