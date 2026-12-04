import { describe, it, expect } from 'vitest'
import { getPriorityTier, getStandardPriorityHex, PRIORITY_HEX } from '../priorityColors'

describe('priorityColors', () => {
  describe('getPriorityTier', () => {
    it('classifica corretamente pelo peso (weight)', () => {
      expect(getPriorityTier('Qualquer Nome', 3)).toBe('urgent')
      expect(getPriorityTier('Qualquer Nome', 4)).toBe('urgent')
      expect(getPriorityTier('Qualquer Nome', 2)).toBe('priority')
      expect(getPriorityTier('Qualquer Nome', 1)).toBe('normal')
      expect(getPriorityTier('Qualquer Nome', 0)).toBe('normal')
    })

    it('classifica urgência/especial pelo nome (com ou sem acentos)', () => {
      expect(getPriorityTier('Urgência')).toBe('urgent')
      expect(getPriorityTier('Atendimento Urgente')).toBe('urgent')
      expect(getPriorityTier('Emergência')).toBe('urgent')
      expect(getPriorityTier('Prioridade Especial (80+ / PCD)')).toBe('urgent')
      expect(getPriorityTier('Idoso 80+')).toBe('urgent')
      expect(getPriorityTier('Autista')).toBe('urgent')
      expect(getPriorityTier('Superprioridade')).toBe('urgent')
    })

    it('classifica prioridade pelo nome', () => {
      expect(getPriorityTier('Prioritário')).toBe('priority')
      expect(getPriorityTier('Preferencial')).toBe('priority')
      expect(getPriorityTier('Idoso 60+')).toBe('priority')
      expect(getPriorityTier('Gestante')).toBe('priority')
    })

    it('usa fallback por cor hexadecimal quando o nome é genérico', () => {
      expect(getPriorityTier('Tipo X', null, '#EF4444')).toBe('urgent')
      expect(getPriorityTier('Tipo X', null, '#f43f5e')).toBe('urgent')
      expect(getPriorityTier('Tipo X', null, '#F59E0B')).toBe('priority')
      expect(getPriorityTier('Tipo X', null, '#eab308')).toBe('priority')
      expect(getPriorityTier('Normal', null, '#06B6D4')).toBe('normal')
    })
  })

  describe('getStandardPriorityHex', () => {
    it('retorna sempre amarelo (#F59E0B) para prioritário e vermelho (#EF4444) para urgência', () => {
      expect(getStandardPriorityHex('Prioritário', '#10B981')).toBe(PRIORITY_HEX.priority)
      expect(getStandardPriorityHex('Prioritário', '#10B981')).toBe('#F59E0B')
      expect(getStandardPriorityHex('Urgência', '#8B5CF6')).toBe(PRIORITY_HEX.urgent)
      expect(getStandardPriorityHex('Prioridade Especial (80+ / PCD)', '#F43F5E')).toBe('#EF4444')
    })

    it('preserva a cor cadastrada ou usa ciano padrão para Normal', () => {
      expect(getStandardPriorityHex('Normal', '#0EA5E9')).toBe('#0EA5E9')
      expect(getStandardPriorityHex('Normal', null)).toBe(PRIORITY_HEX.normal)
    })
  })
})
