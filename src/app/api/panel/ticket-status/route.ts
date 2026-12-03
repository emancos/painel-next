import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { tickets } from '@/lib/db/schema'
import { and, eq, sql } from 'drizzle-orm'
import { publishAttendantEvent } from '@/lib/redis'
import { getCurrentUser, verifyPanelToken } from '@/lib/auth'
import { checkRateLimit } from '@/lib/rateLimit'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const { unitId, ticketId, status, queueLength } = body

    if (!unitId || !ticketId || !status) {
      return NextResponse.json({ error: 'Parâmetros unitId, ticketId e status são obrigatórios.' }, { status: 400 })
    }

    if (!UUID_REGEX.test(unitId) || !UUID_REGEX.test(ticketId)) {
      return NextResponse.json({ error: 'Identificadores inválidos.' }, { status: 400 })
    }

    if (status !== 'PLAYING' && status !== 'PLAYED') {
      return NextResponse.json({ error: 'Status de reprodução inválido.' }, { status: 400 })
    }

    // Autenticação: aceita token assinado do Painel de TV para esta unidade ou sessão autenticada
    const panelToken = req.headers.get('x-panel-token')
    const panelVerification = await verifyPanelToken(panelToken, unitId)
    if (!panelVerification.valid) {
      const sessionUser = await getCurrentUser()
      if (!sessionUser) {
        return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })
      }
    }

    // Rate limit por unidade (evita flood de escrita/eventos)
    const rl = await checkRateLimit({
      key: `panel-status:${unitId}`,
      maxAttempts: 120,
      windowSeconds: 60,
    })
    if (!rl.allowed) {
      return NextResponse.json({ error: 'Limite de requisições excedido.' }, { status: 429 })
    }

    // 1. Atualiza atomicamente o broadcastStatus apenas se o ticket pertencer à unidade e estiver em CALLED
    const [updated] = await db
      .update(tickets)
      .set({
        metadata: sql`jsonb_set(COALESCE(${tickets.metadata}, '{}'::jsonb), '{broadcastStatus}', ${JSON.stringify(status)}::jsonb)`,
      })
      .where(and(eq(tickets.id, ticketId), eq(tickets.unitId, unitId), eq(tickets.status, 'CALLED')))
      .returning({ id: tickets.id })

    if (!updated) {
      return NextResponse.json({ error: 'Senha não encontrada ou não está em chamada ativa nesta unidade.' }, { status: 404 })
    }

    // 2. Dispara evento apenas no canal autenticado de atendentes
    await publishAttendantEvent(unitId, {
      type: status === 'PLAYING' ? 'TICKET_PLAYING' : 'TICKET_PLAYED',
      timestamp: new Date().toISOString(),
      payload: {
        ticketId,
        status,
        queueLengthRemaining: typeof queueLength === 'number' ? Math.max(0, Math.min(100, queueLength)) : 0,
      },
    })

    return NextResponse.json({ success: true, ticketId, status })
  } catch (err) {
    console.error('[API ticket-status] Erro:', err)
    return NextResponse.json({ error: 'Erro ao processar status de reprodução.' }, { status: 500 })
  }
}
