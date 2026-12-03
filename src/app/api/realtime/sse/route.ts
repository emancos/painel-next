import { NextRequest } from 'next/server'
import { createRedisSubscriber } from '@/lib/redis'
import { getCurrentUser } from '@/lib/auth'

export const dynamic = 'force-dynamic'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(req: NextRequest) {
  const searchParams = req.nextUrl.searchParams
  const unitId = searchParams.get('unitId')
  const scope = searchParams.get('scope') || 'panel'

  if (!unitId || !UUID_REGEX.test(unitId)) {
    return new Response('Parâmetro unitId inválido ou obrigatório.', { status: 400 })
  }

  if (scope !== 'panel' && scope !== 'attendant') {
    return new Response('Escopo SSE inválido.', { status: 400 })
  }

  // O canal de operadores (attendant) recebe eventos internos (emissão, fila, status) e exige sessão autenticada
  if (scope === 'attendant') {
    const sessionUser = await getCurrentUser()
    if (!sessionUser) {
      return new Response('Não autorizado.', { status: 401 })
    }
    if (!['ADMIN', 'ATTENDANT'].includes(sessionUser.role)) {
      return new Response('Acesso negado.', { status: 403 })
    }
  }

  const channel = scope === 'attendant' ? `unit:${unitId}:attendants` : `unit:${unitId}:panel`

  const encoder = new TextEncoder()
  let subscriber: ReturnType<typeof createRedisSubscriber> | null = null
  let heartbeatTimer: NodeJS.Timeout | null = null

  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode(`event: connected\ndata: ${JSON.stringify({ status: 'connected', unitId, scope })}\n\n`)
      )

      try {
        subscriber = createRedisSubscriber()

        subscriber.subscribe(channel, (err) => {
          if (err) {
            console.error(`[SSE] Erro ao subscrever canal ${channel}:`, err)
            controller.enqueue(
              encoder.encode(`event: error\ndata: ${JSON.stringify({ message: 'Falha no canal Redis' })}\n\n`)
            )
          }
        })

        subscriber.on('message', (_ch, message) => {
          try {
            controller.enqueue(encoder.encode(`data: ${message}\n\n`))
          } catch {
            // Controller já pode ter sido fechado pelo cliente
          }
        })
      } catch (err) {
        console.warn('[SSE] Redis indisponível no momento. Conexão mantida em fallback local:', (err as Error).message)
      }

      heartbeatTimer = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(': heartbeat\n\n'))
        } catch {
          if (heartbeatTimer) clearInterval(heartbeatTimer)
        }
      }, 15000)
    },

    cancel() {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer)
        heartbeatTimer = null
      }
      if (subscriber) {
        subscriber.unsubscribe().catch(() => {})
        subscriber.quit().catch(() => {})
        subscriber = null
      }
    },
  })

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-store, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  })
}
