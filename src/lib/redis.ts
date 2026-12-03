import Redis from 'ioredis'

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379'

// Global singleton to prevent multiple connections in both dev and production
declare global {
  // eslint-disable-next-line no-var
  var __redisClient: Redis | undefined
}

export function getRedisClient(): Redis {
  if (!global.__redisClient) {
    global.__redisClient = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      lazyConnect: true,
      retryStrategy(times) {
        const delay = Math.min(times * 500, 3000)
        return delay
      },
    })

    global.__redisClient.on('error', (err) => {
      if (process.env.NODE_ENV === 'development') {
        console.warn('[Redis] Connection warning (running in degraded fallback mode):', err.message)
      } else {
        console.error('[Redis] Connection error:', err.message)
      }
    })
  }

  return global.__redisClient
}

/**
 * Cria uma nova conexão dedicada para Subscriptions (Pub/Sub do Redis).
 * Clientes no modo de inscrição não podem executar outros comandos.
 */
export function createRedisSubscriber(): Redis {
  const sub = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  })

  sub.on('error', (err) => {
    console.warn('[Redis Sub] Warning:', err.message)
  })

  return sub
}

export interface PanelEvent<T = unknown> {
  type:
    | 'TICKET_CALLED'
    | 'TICKET_UPDATED'
    | 'TICKET_FINISHED'
    | 'TICKET_CANCELLED'
    | 'CONFIG_CHANGED'
    | 'TICKET_PLAYING'
    | 'TICKET_PLAYED'
    | 'TICKET_ISSUED'
    | 'PANEL_RESET'
    | 'DAILY_RESET'
  timestamp: string
  payload: T
}

/**
 * Publica evento no canal público do Painel de TV (apenas dados minimizados/LGPD).
 */
export async function publishPanelEvent<T>(unitId: string, event: PanelEvent<T>): Promise<void> {
  try {
    const client = getRedisClient()
    const channel = `unit:${unitId}:panel`
    await client.publish(channel, JSON.stringify(event))
  } catch (error) {
    console.error(`[Redis] Erro ao publicar no canal unit:${unitId}:panel:`, error)
  }
}

/**
 * Publica evento no canal restrito dos operadores autenticados (Atendimento/Admin).
 */
export async function publishAttendantEvent<T>(unitId: string, event: PanelEvent<T>): Promise<void> {
  try {
    const client = getRedisClient()
    const channel = `unit:${unitId}:attendants`
    await client.publish(channel, JSON.stringify(event))
  } catch (error) {
    console.error(`[Redis] Erro ao publicar no canal unit:${unitId}:attendants:`, error)
  }
}
