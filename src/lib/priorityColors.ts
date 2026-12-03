export type PriorityTier = 'urgent' | 'priority' | 'normal'

export const PRIORITY_HEX: Record<PriorityTier, string> = {
  normal: '#06B6D4',
  priority: '#F59E0B',
  urgent: '#EF4444',
}

/**
 * Classifica uma prioridade em 'urgent' (vermelho), 'priority' (amarelo) ou 'normal' (ciano).
 * Garante consistência visual mesmo quando os nomes variam (ex.: "Urgência", "Prioridade Especial (80+ / PCD)", "Prioritário").
 */
export function getPriorityTier(
  priorityName?: string | null,
  priorityWeight?: number | null,
  priorityColor?: string | null
): PriorityTier {
  if (typeof priorityWeight === 'number') {
    if (priorityWeight >= 3) return 'urgent'
    if (priorityWeight === 2) return 'priority'
    if (priorityWeight <= 1) return 'normal'
  }

  const name = (priorityName || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')

  if (
    name.includes('urgen') ||
    name.includes('emerg') ||
    name.includes('especial') ||
    name.includes('super') ||
    name.includes('pcd') ||
    name.includes('80') ||
    name.includes('autista')
  ) {
    return 'urgent'
  }

  if (
    name.includes('priorit') ||
    name.includes('pref') ||
    name.includes('60') ||
    name.includes('gestan') ||
    name.includes('idoso')
  ) {
    return 'priority'
  }

  const hex = (priorityColor || '').trim().toLowerCase()
  if (hex === '#ef4444' || hex === '#dc2626' || hex === '#f43f5e' || hex === '#e11d48') {
    return 'urgent'
  }
  if (hex === '#f59e0b' || hex === '#eab308' || hex === '#d97706') {
    return 'priority'
  }

  return 'normal'
}

/**
 * Retorna sempre o hex padronizado:
 * - Prioritário -> Amarelo (#F59E0B)
 * - Urgente / Especial -> Vermelho (#EF4444)
 * - Normal -> Ciano (#06B6D4) ou a cor cadastrada
 */
export function getStandardPriorityHex(
  priorityName?: string | null,
  priorityColor?: string | null,
  priorityWeight?: number | null
): string {
  const tier = getPriorityTier(priorityName, priorityWeight, priorityColor)
  if (tier === 'urgent') return PRIORITY_HEX.urgent
  if (tier === 'priority') return PRIORITY_HEX.priority
  return priorityColor || PRIORITY_HEX.normal
}
