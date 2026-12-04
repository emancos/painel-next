import { describe, it, expect } from 'vitest'
import { getOperationalDate, getOperationalCycleStart } from '../operational-cycle'

describe('operational-cycle', () => {
  describe('getOperationalDate', () => {
    it('retorna o dia atual quando o horário local é igual ou posterior ao reset', () => {
      // 2026-05-10 10:00 BRT = 2026-05-10T13:00:00Z
      const now = new Date('2026-05-10T13:00:00Z')
      expect(getOperationalDate('07:00', 'America/Sao_Paulo', now)).toBe('2026-05-10')
      expect(getOperationalDate('10:00', 'America/Sao_Paulo', now)).toBe('2026-05-10')
    })

    it('retorna o dia anterior quando o horário local é anterior ao horário de reset', () => {
      // 2026-05-10 06:30 BRT = 2026-05-10T09:30:00Z
      const now = new Date('2026-05-10T09:30:00Z')
      expect(getOperationalDate('07:00', 'America/Sao_Paulo', now)).toBe('2026-05-09')
    })

    it('retorna a própria data quando o reset é 00:00', () => {
      // 2026-05-10 00:05 BRT = 2026-05-10T03:05:00Z
      const now = new Date('2026-05-10T03:05:00Z')
      expect(getOperationalDate('00:00', 'America/Sao_Paulo', now)).toBe('2026-05-10')
    })
  })

  describe('getOperationalCycleStart', () => {
    it('calcula o timestamp UTC exato do início do ciclo em America/Sao_Paulo (-03:00)', () => {
      // 2026-05-10 10:00 BRT -> início do ciclo às 07:00 BRT = 2026-05-10T10:00:00.000Z
      const now = new Date('2026-05-10T13:00:00Z')
      const cycleStart = getOperationalCycleStart('07:00', 'America/Sao_Paulo', now)
      expect(cycleStart.toISOString()).toBe('2026-05-10T10:00:00.000Z')
    })

    it('retrocede para o ciclo do dia anterior antes do horário de reset', () => {
      // 2026-05-10 05:00 BRT -> ciclo iniciado em 2026-05-09 07:00 BRT = 2026-05-09T10:00:00.000Z
      const now = new Date('2026-05-10T08:00:00Z')
      const cycleStart = getOperationalCycleStart('07:00', 'America/Sao_Paulo', now)
      expect(cycleStart.toISOString()).toBe('2026-05-09T10:00:00.000Z')
    })
  })
})
