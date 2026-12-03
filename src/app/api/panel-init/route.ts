import { NextRequest, NextResponse } from 'next/server'
import { getPanelInitialData } from '@/actions/tickets'
import { createPanelToken } from '@/lib/auth'

export const dynamic = 'force-dynamic'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(req: NextRequest) {
  const searchParams = req.nextUrl.searchParams
  const unitId = searchParams.get('unitId')
  const servicesParam = searchParams.get('services')

  if (!unitId || !UUID_REGEX.test(unitId)) {
    return NextResponse.json({ error: 'Parâmetro unitId inválido ou obrigatório.' }, { status: 400 })
  }

  const serviceIds = servicesParam
    ? servicesParam
        .split(',')
        .map((s) => s.trim())
        .filter((s) => UUID_REGEX.test(s))
    : undefined

  try {
    const data = await getPanelInitialData(unitId, serviceIds)
    const panelToken = data.unit ? await createPanelToken(data.unit.id) : null
    return NextResponse.json(
      { ...data, panelToken },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        },
      }
    )
  } catch (error) {
    console.error('[API panel-init] Erro ao carregar dados:', error)
    return NextResponse.json({
      unit: { name: 'Unidade de Atendimento', code: 'UNI01' },
      allServices: [],
      currentTicket: null,
      history: [],
      panelToken: null,
    })
  }
}
