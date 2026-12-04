import { describe, it, expect } from 'vitest'
import {
  naturalizeCustomerName,
  spellOutNumber,
  formatLocationCascade,
  buildTicketAnnouncement,
} from '../speech-normalizer'

describe('speech-normalizer', () => {
  describe('naturalizeCustomerName', () => {
    it('capitaliza nomes respeitando preposições em português', () => {
      expect(naturalizeCustomerName('MARIA DA SILVA SANTOS')).toBe('Maria da Silva Santos')
      expect(naturalizeCustomerName('  joao   de   souza  ')).toBe('Joao de Souza')
      expect(naturalizeCustomerName('')).toBe('')
      expect(naturalizeCustomerName(null)).toBe('')
    })

    it('anonimiza o sobrenome quando lgpdMode=true', () => {
      expect(naturalizeCustomerName('MARIA DA SILVA SANTOS', true)).toBe('Maria S.')
      expect(naturalizeCustomerName('Carlos', true)).toBe('Carlos')
    })
  })

  describe('spellOutNumber', () => {
    it('soletra dígitos com padding padrão de 3 casas', () => {
      expect(spellOutNumber(3)).toBe('zero, zero, três')
      expect(spellOutNumber(42)).toBe('zero, quatro, dois')
      expect(spellOutNumber(105)).toBe('um, zero, cinco')
    })
  })

  describe('formatLocationCascade', () => {
    it('formata cascata completa com andar, sala e posto', () => {
      const res = formatLocationCascade('1º Andar', 'Regulação TFD', '09', 'Mesa', 2, 'Sala')
      expect(res.place).toBe('Mesa 02')
      expect(res.short).toBe('02')
      expect(res.formatted).toContain('1º Andar')
      expect(res.formatted).toContain('Mesa 02')
    })

    it('aplica fallback Guichê 01 quando localização está ausente', () => {
      const res = formatLocationCascade(null, null, null, null, null)
      expect(res.place).toBe('Guichê 01')
      expect(res.short).toBe('01')
    })
  })

  describe('buildTicketAnnouncement', () => {
    it('monta plainText e SSML respeitando lgpdMode e includeCustomerName', () => {
      const resLgpd = buildTicketAnnouncement(
        {
          ticketPrefix: 'P',
          ticketNumber: 7,
          formattedTicket: 'P007',
          locationName: 'Guichê',
          locationNumber: 3,
          customerName: 'Ana Paula Ferreira',
        },
        { lgpdMode: true, includeCustomerName: true }
      )
      expect(resLgpd.plainText).toContain('Ana F.:')
      expect(resLgpd.plainText).not.toContain('Ferreira')
      expect(resLgpd.ssml).toContain('<speak')

      const resNoName = buildTicketAnnouncement(
        {
          ticketPrefix: 'A',
          ticketNumber: 1,
          formattedTicket: 'A001',
          locationName: 'Mesa',
          locationNumber: 1,
          customerName: 'Ana Paula Ferreira',
        },
        { includeCustomerName: false }
      )
      expect(resNoName.plainText).not.toContain('Ana')
    })
  })
})
