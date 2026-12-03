import { getRedisClient } from './redis'

interface MemoryBucket {
  count: number
  resetAt: number
}

const memoryBuckets = new Map<string, MemoryBucket>()

function cleanupMemoryBuckets(now: number) {
  if (memoryBuckets.size < 500) return
  for (const [k, v] of memoryBuckets.entries()) {
    if (v.resetAt <= now) {
      memoryBuckets.delete(k)
    }
  }
}

/**
 * Rate limiter simples baseado em janela fixa (Redis com fallback em memória).
 * Retorna { allowed, remaining, retryAfterSeconds }.
 */
export async function checkRateLimit(params: {
  key: string
  maxAttempts: number
  windowSeconds: number
}): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number }> {
  const { key, maxAttempts, windowSeconds } = params
  const redisKey = `rl:${key}`

  try {
    const redis = getRedisClient()
    const current = await redis.incr(redisKey)
    if (current === 1) {
      await redis.expire(redisKey, windowSeconds)
    }
    const ttl = await redis.ttl(redisKey)
    const retryAfterSeconds = ttl > 0 ? ttl : windowSeconds
    return {
      allowed: current <= maxAttempts,
      remaining: Math.max(0, maxAttempts - current),
      retryAfterSeconds,
    }
  } catch {
    // Fallback em memória caso Redis não esteja acessível
    const now = Date.now()
    cleanupMemoryBuckets(now)
    const existing = memoryBuckets.get(redisKey)
    if (!existing || existing.resetAt <= now) {
      memoryBuckets.set(redisKey, { count: 1, resetAt: now + windowSeconds * 1000 })
      return { allowed: true, remaining: Math.max(0, maxAttempts - 1), retryAfterSeconds: windowSeconds }
    }

    existing.count += 1
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000))
    return {
      allowed: existing.count <= maxAttempts,
      remaining: Math.max(0, maxAttempts - existing.count),
      retryAfterSeconds,
    }
  }
}

/**
 * Reseta contador de rate limit (ex.: após login bem-sucedido).
 */
export async function resetRateLimit(key: string): Promise<void> {
  const redisKey = `rl:${key}`
  memoryBuckets.delete(redisKey)
  try {
    const redis = getRedisClient()
    await redis.del(redisKey)
  } catch {
    // Ignora falha do Redis no reset
  }
}
