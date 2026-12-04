import { describe, it, expect } from 'vitest'
import { getUserRoleBadge, formatRoleName } from '../roles'

describe('roles', () => {
  it('retorna rótulos e badges corretos para cada perfil', () => {
    expect(getUserRoleBadge('ADMIN').label).toBe('Administrador Geral')
    expect(getUserRoleBadge('ATTENDANT').label).toBe('Atendente')
    expect(getUserRoleBadge('TRIAGE').label).toBe('Operador de Triagem')
    expect(getUserRoleBadge('MANAGER').label).toBe('Gerente')
    expect(getUserRoleBadge('CUSTOM').label).toBe('CUSTOM')
    expect(getUserRoleBadge(undefined).label).toBe('Usuário')
  })

  it('formatRoleName retorna o mesmo label de getUserRoleBadge', () => {
    expect(formatRoleName('ADMIN')).toBe('Administrador Geral')
    expect(formatRoleName('TRIAGE')).toBe('Operador de Triagem')
  })
})
