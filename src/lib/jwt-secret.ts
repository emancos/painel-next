const INSECURE_DEFAULT_SECRETS = new Set([
  'super_secret_jwt_chamados_2026_key',
  'super_secret_jwt_painel_next_production_key_2026',
  'changeme',
  'secret',
])

const DEV_FALLBACK_SECRET = 'dev_only_local_jwt_secret_painel_next_do_not_use_in_prod_32c'

/**
 * Retorna a chave JWT em formato Uint8Array (compatível com Edge Runtime e Node.js).
 * Em produção, exige JWT_SECRET definido, forte (>= 32 chars) e diferente dos exemplos.
 */
export function getJwtSecret(): Uint8Array {
  const raw = process.env.JWT_SECRET?.trim()

  if (process.env.NODE_ENV === 'production') {
    if (!raw || raw.length < 32 || INSECURE_DEFAULT_SECRETS.has(raw)) {
      throw new Error(
        '[Security] JWT_SECRET ausente, curto (< 32 caracteres) ou usando valor padrão inseguro em produção.'
      )
    }
    return new TextEncoder().encode(raw)
  }

  return new TextEncoder().encode(raw || DEV_FALLBACK_SECRET)
}

export const SESSION_COOKIE_NAME = 'chamados_session'
