import { describe, it, expect, afterEach } from 'vitest'
import { getJwtSecret } from '../jwt-secret'

describe('getJwtSecret', () => {
  const originalEnv = { ...process.env }

  afterEach(() => {
    process.env = { ...originalEnv }
  })

  it('rejeita segredo ausente em produção', () => {
    ;(process.env as any).NODE_ENV = 'production'
    delete process.env.JWT_SECRET
    expect(() => getJwtSecret()).toThrow(/JWT_SECRET/)
  })

  it('rejeita segredo curto (< 32 chars) em produção', () => {
    ;(process.env as any).NODE_ENV = 'production'
    process.env.JWT_SECRET = 'chave_curta_12345'
    expect(() => getJwtSecret()).toThrow(/JWT_SECRET/)
  })

  it('rejeita segredos padrão inseguros em produção', () => {
    ;(process.env as any).NODE_ENV = 'production'
    process.env.JWT_SECRET = 'super_secret_jwt_chamados_2026_key'
    expect(() => getJwtSecret()).toThrow(/JWT_SECRET/)

    process.env.JWT_SECRET = 'super_secret_jwt_painel_next_production_key_2026'
    expect(() => getJwtSecret()).toThrow(/JWT_SECRET/)
  })

  it('aceita segredo forte (>= 32 chars) em produção', () => {
    ;(process.env as any).NODE_ENV = 'production'
    const strong = 'a9f8d7c6b5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0'
    process.env.JWT_SECRET = strong
    const secret = getJwtSecret()
    expect(secret).toBeInstanceOf(Uint8Array)
    expect(new TextDecoder().decode(secret)).toBe(strong)
  })

  it('usa fallback local em desenvolvimento quando JWT_SECRET não está definido', () => {
    ;(process.env as any).NODE_ENV = 'development'
    delete process.env.JWT_SECRET
    const secret = getJwtSecret()
    expect(secret.byteLength).toBeGreaterThanOrEqual(32)
  })
})
