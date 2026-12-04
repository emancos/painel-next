'use server'

import { eq, and, desc, asc, inArray, sql, lte, gte, lt, or, isNull, isNotNull } from 'drizzle-orm'
import { db } from '@/lib/db'
import { tickets, dailyCounters, services, priorities, locations, ticketsHistory, units, users, rooms, floors } from '@/lib/db/schema'
import { publishPanelEvent, publishAttendantEvent } from '@/lib/redis'
import { buildTicketAnnouncement, formatLocationCascade, naturalizeCustomerName } from '@/lib/speech-normalizer'
import { getOperationalDate, getOperationalCycleStart } from '@/lib/operational-cycle'
import { requireAuth } from '@/lib/auth'

/**
 * Formata o nome do cidadão para exibição pública (Painel de TV / SSE),
 * respeitando as políticas de privacidade/LGPD da unidade.
 */
function formatPublicCustomerName(customerName?: string | null, speechConfig?: any): string | null {
  if (!customerName || !customerName.trim()) return null
  if (speechConfig?.includeCustomerName === false) return null
  if (speechConfig?.lgpdMode === true) {
    return naturalizeCustomerName(customerName, true) || null
  }
  return customerName.trim()
}

/**
 * Constrói um DTO minimizado e seguro para transmissão pública ao Painel de TV,
 * omitindo customerDoc (CPF/documento), userId e metadados internos.
 */
function buildPublicPanelTicketPayload(params: {
  ticket: {
    id: string
    unitId: string
    serviceId: string
    formattedTicket: string
    ticketPrefix: string
    ticketNumber: number
    customerName?: string | null
    calledAt?: Date | string | null
  }
  serviceName: string
  priorityName: string
  priorityColor: string
  locationName: string
  locationPlace: string
  locationShort: string
  floorName?: string | null
  roomName?: string | null
  roomNumber?: string | null
  speechConfig?: any
}) {
  return {
    id: params.ticket.id,
    unitId: params.ticket.unitId,
    serviceId: params.ticket.serviceId,
    formattedTicket: params.ticket.formattedTicket,
    ticketPrefix: params.ticket.ticketPrefix,
    ticketNumber: params.ticket.ticketNumber,
    customerName: formatPublicCustomerName(params.ticket.customerName, params.speechConfig),
    serviceName: params.serviceName,
    priorityName: params.priorityName,
    priorityColor: params.priorityColor,
    locationName: params.locationName,
    locationPlace: params.locationPlace,
    locationShort: params.locationShort,
    floorName: params.floorName || null,
    roomName: params.roomName || null,
    roomNumber: params.roomNumber || null,
    calledAt: params.ticket.calledAt || null,
  }
}

/**
 * Retorna apenas os dados públicos de identidade visual da unidade (usado em / e /login).
 * Não expõe nomes de operadores, guichês, IDs de usuários ou metadados internos.
 */
export async function getPublicUnitBranding(unitId?: string) {
  let unit
  if (unitId) {
    const [u] = await db
      .select({
        id: units.id,
        name: units.name,
        subtitle: units.subtitle,
        logoUrl: units.logoUrl,
      })
      .from(units)
      .where(eq(units.id, unitId))
      .limit(1)
    unit = u
  } else {
    const [u] = await db
      .select({
        id: units.id,
        name: units.name,
        subtitle: units.subtitle,
        logoUrl: units.logoUrl,
      })
      .from(units)
      .limit(1)
    unit = u
  }

  if (!unit) return null

  const [waitingTickets] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(tickets)
    .where(and(eq(tickets.unitId, unit.id), eq(tickets.status, 'ISSUED')))

  return {
    unit,
    waitingCount: waitingTickets?.count || 0,
  }
}

export interface IssueTicketInput {
  unitId: string
  serviceId: string
  priorityId: number
  customerName?: string
  customerDoc?: string
}

/**
 * Obtém a unidade padrão ou especificada, juntamente com serviços, prioridades, locais, andares e salas.
 */
export async function getUnitData(unitId?: string) {
  await requireAuth(['ADMIN', 'ATTENDANT', 'TRIAGE'])
  let unit
  if (unitId) {
    const [u] = await db.select().from(units).where(eq(units.id, unitId)).limit(1)
    unit = u
  } else {
    const [u] = await db.select().from(units).limit(1)
    unit = u
  }

  if (!unit) {
    return null
  }

  const [rawServices, activePriorities, activeLocations, waitingTickets, unitFloors, unitRooms] = await Promise.all([
    db
      .select({
        id: services.id,
        unitId: services.unitId,
        roomId: services.roomId,
        userId: services.userId,
        name: services.name,
        prefix: services.prefix,
        weight: services.weight,
        active: services.active,
        metadata: services.metadata,
        createdAt: services.createdAt,
        attendantName: users.name,
      })
      .from(services)
      .leftJoin(users, eq(services.userId, users.id))
      .where(and(eq(services.unitId, unit.id), eq(services.active, true)))
      .orderBy(asc(services.name)),
    db.select().from(priorities).where(eq(priorities.active, true)).orderBy(asc(priorities.id)),
    db
      .select({
        id: locations.id,
        name: locations.name,
        number: locations.number,
        roomId: locations.roomId,
        currentUserId: locations.currentUserId,
        active: locations.active,
        roomName: rooms.name,
        roomNumber: rooms.number,
        floorName: floors.name,
      })
      .from(locations)
      .leftJoin(rooms, eq(locations.roomId, rooms.id))
      .leftJoin(floors, eq(rooms.floorId, floors.id))
      .where(and(eq(locations.unitId, unit.id), eq(locations.active, true)))
      .orderBy(asc(locations.number)),
    db.select({ count: sql<number>`count(*)::int` }).from(tickets).where(and(eq(tickets.unitId, unit.id), eq(tickets.status, 'ISSUED'))),
    db.select().from(floors).where(and(eq(floors.unitId, unit.id), eq(floors.active, true))).orderBy(asc(floors.number)),
    db.select().from(rooms).where(and(eq(rooms.unitId, unit.id), eq(rooms.active, true))).orderBy(asc(rooms.name)),
  ])

  // Resolve a sala e o posto onde o atendente específico do serviço está lotado
  const activeServices = rawServices.map((s) => {
    let effectiveRoomId = s.roomId || null
    let attendantLocationName: string | null = null
    let attendantRoomName: string | null = null
    let attendantRoomNumber: string | null = null

    if (s.userId) {
      const loc = activeLocations.find((l) => l.currentUserId === s.userId)
      if (loc) {
        attendantLocationName = `${loc.name} ${loc.number.toString().padStart(2, '0')}`
        if (loc.roomId) {
          effectiveRoomId = loc.roomId
          attendantRoomName = loc.roomName || null
          attendantRoomNumber = loc.roomNumber || null
        }
      }
    }

    return {
      ...s,
      roomId: effectiveRoomId,
      attendantName: s.attendantName || null,
      locationName: attendantLocationName,
      roomName: attendantRoomName,
      roomNumber: attendantRoomNumber,
    }
  })

  const unitMeta = (unit?.metadata as any) || {}
  const unitCfg = unitMeta.attendanceConfig || {}
  const attendanceConfig = {
    defaultOrderMode: (unitCfg.defaultOrderMode as 'PRIORITY' | 'INTERLEAVED') || 'PRIORITY',
    allowManualQueueSelection: unitCfg.allowManualQueueSelection ?? true,
    autoResetEnabled: unitCfg.autoResetEnabled ?? true,
    autoResetTime: unitCfg.autoResetTime || '00:00',
    autoResetClearQueue: unitCfg.autoResetClearQueue ?? false,
    lastManualResetAt: unitCfg.lastManualResetAt || null,
  }

  return {
    unit,
    services: activeServices,
    priorities: activePriorities,
    locations: activeLocations,
    floors: unitFloors,
    rooms: unitRooms,
    waitingCount: waitingTickets[0]?.count || 0,
    attendanceConfig,
  }
}

/**
 * Emite uma nova senha para a fila com incremento atômico de número diário.
 */
export async function issueTicket(input: IssueTicketInput) {
  await requireAuth(['ADMIN', 'ATTENDANT', 'TRIAGE'])
  // 0. Obter configurações de reset automático de horário e timezone da unidade
  const [unitRecord] = await db
    .select({ metadata: units.metadata, timezone: units.timezone })
    .from(units)
    .where(eq(units.id, input.unitId))
    .limit(1)

  const attendanceConfig = (unitRecord?.metadata as any)?.attendanceConfig
  const autoResetEnabled = attendanceConfig?.autoResetEnabled ?? true
  const autoResetTime = autoResetEnabled ? (attendanceConfig?.autoResetTime || '00:00') : '00:00'
  const timeZone = unitRecord?.timezone || 'America/Sao_Paulo'
  const today = getOperationalDate(autoResetTime, timeZone)

  // 1. Obter serviço para recuperar prefixo
  const [service] = await db
    .select()
    .from(services)
    .where(and(eq(services.id, input.serviceId), eq(services.unitId, input.unitId)))
    .limit(1)

  if (!service) {
    throw new Error('Serviço não encontrado para a unidade informada.')
  }

  const [priority] = await db
    .select()
    .from(priorities)
    .where(eq(priorities.id, input.priorityId))
    .limit(1)

  // 2. Incrementar atomicamente o contador diário
  const [counter] = await db
    .insert(dailyCounters)
    .values({
      unitId: input.unitId,
      serviceId: input.serviceId,
      date: today,
      currentNumber: 1,
    })
    .onConflictDoUpdate({
      target: [dailyCounters.unitId, dailyCounters.serviceId, dailyCounters.date],
      set: {
        currentNumber: sql`${dailyCounters.currentNumber} + 1`,
      },
    })
    .returning()

  const ticketNumber = counter.currentNumber
  const formattedTicket = `${service.prefix}${ticketNumber.toString().padStart(3, '0')}`

  // 3. Quantidade de pessoas à frente com separação estrita por sala ou serviço específico
  // Regra A: Se o serviço for vinculado a um usuário específico da sala, conta apenas a fila deste serviço
  // Regra B: Se o serviço for vinculado a uma sala (sem usuário exclusivo), conta apenas a fila dos serviços gerais da sala (onde userId IS NULL)
  // Regra C: Se o serviço for geral (sem sala e sem usuário), conta apenas a fila deste serviço geral
  let targetServiceIds: string[] = [service.id]

  if (service.userId) {
    targetServiceIds = [service.id]
  } else if (service.roomId) {
    const roomServices = await db
      .select({ id: services.id })
      .from(services)
      .where(
        and(
          eq(services.unitId, input.unitId),
          eq(services.roomId, service.roomId),
          isNull(services.userId),
          eq(services.active, true)
        )
      )

    if (roomServices.length > 0) {
      targetServiceIds = roomServices.map((s) => s.id)
    }
  } else {
    targetServiceIds = [service.id]
  }

  // Contagem atômica das pessoas à frente ANTES de inserir a nova senha na fila
  const [ahead] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(tickets)
    .where(
      and(
        eq(tickets.unitId, input.unitId),
        eq(tickets.status, 'ISSUED'),
        inArray(tickets.serviceId, targetServiceIds)
      )
    )

  const peopleAhead = ahead?.count ?? 0

  // 4. Inserir a nova senha na fila
  const [newTicket] = await db
    .insert(tickets)
    .values({
      unitId: input.unitId,
      serviceId: input.serviceId,
      priorityId: input.priorityId,
      ticketNumber,
      ticketPrefix: service.prefix,
      formattedTicket,
      status: 'ISSUED',
      customerName: input.customerName || null,
      customerDoc: input.customerDoc || null,
    })
    .returning()

  // 4.1 Identifica nome e número da sala se o serviço for vinculado a uma sala ou operador
  let serviceRoomName: string | null = null
  let serviceRoomNumber: string | null = null
  let effectiveRoomId = service.roomId || null

  if (!effectiveRoomId && service.userId) {
    const [userLoc] = await db
      .select({ roomId: locations.roomId })
      .from(locations)
      .where(and(eq(locations.currentUserId, service.userId), eq(locations.active, true)))
      .limit(1)
    if (userLoc?.roomId) {
      effectiveRoomId = userLoc.roomId
    }
  }

  if (effectiveRoomId) {
    const [roomRecord] = await db
      .select({ name: rooms.name, number: rooms.number })
      .from(rooms)
      .where(eq(rooms.id, effectiveRoomId))
      .limit(1)
    serviceRoomName = roomRecord?.name || null
    serviceRoomNumber = roomRecord?.number || null
  }

  // 5. Notifica atendentes autenticados em tempo real (nunca publica PII de emissão no canal público da TV)
  await publishAttendantEvent(input.unitId, {
    type: 'TICKET_ISSUED',
    timestamp: new Date().toISOString(),
    payload: {
      ticketId: newTicket.id,
      formattedTicket,
      ticketPrefix: service.prefix,
      ticketNumber,
      serviceId: input.serviceId,
      serviceName: service.name,
      roomId: effectiveRoomId,
      roomName: serviceRoomName,
      roomNumber: serviceRoomNumber,
      priorityId: input.priorityId,
      priorityName: priority?.name || 'Normal',
      priorityColor: priority?.colorHex || '#06B6D4',
      customerName: input.customerName || null,
      createdAt: newTicket.createdAt,
      assignedUserId: service.userId || null,
    },
  })

  return {
    ...newTicket,
    serviceName: service.name,
    roomId: effectiveRoomId,
    roomName: serviceRoomName,
    roomNumber: serviceRoomNumber,
    priorityName: priority?.name || 'Normal',
    priorityColor: priority?.colorHex || '#06B6D4',
    peopleAhead,
  }
}

/**
 * Determina a sala e o andar efetivos de atendimento em cascata:
 * 1. Prioridade para a sala vinculada diretamente à Mesa/Guichê.
 * 2. Se o serviço for vinculado a um operador específico (userId), resolve a sala da lotação desse operador.
 * 3. Se a Mesa/Guichê for geral (sem sala cadastrada), herda a sala e andar vinculado ao Serviço da senha.
 * 4. Fallback pela lotação do atendente que está realizando a chamada.
 */
async function resolveEffectiveRoomAndFloor(params: {
  locationRoomId?: string | null
  locationRoomName?: string | null
  locationRoomNumber?: string | null
  locationFloorName?: string | null
  serviceRoomId?: string | null
  serviceUserId?: string | null
  callingUserId?: string | null
  unitId?: string | null
}): Promise<{
  roomId: string | null
  roomName: string | null
  roomNumber: string | null
  floorName: string | null
}> {
  // 1. Prioridade para a sala vinculada diretamente à Mesa/Guichê
  if (params.locationRoomName || params.locationRoomNumber) {
    return {
      roomId: params.locationRoomId || null,
      roomName: params.locationRoomName || null,
      roomNumber: params.locationRoomNumber || null,
      floorName: params.locationFloorName || null,
    }
  }

  if (params.locationRoomId) {
    const [locRoom] = await db
      .select({
        id: rooms.id,
        name: rooms.name,
        number: rooms.number,
        floorName: floors.name,
      })
      .from(rooms)
      .leftJoin(floors, eq(rooms.floorId, floors.id))
      .where(eq(rooms.id, params.locationRoomId))
      .limit(1)

    if (locRoom) {
      return {
        roomId: locRoom.id,
        roomName: locRoom.name || null,
        roomNumber: locRoom.number || null,
        floorName: locRoom.floorName || null,
      }
    }
  }

  // 2. Se o serviço for vinculado a um operador específico (ou tiver callingUserId), resolve a sala da lotação desse operador
  const targetUserId = params.serviceUserId || params.callingUserId
  if (targetUserId) {
    const [userLoc] = await db
      .select({
        roomId: locations.roomId,
        roomName: rooms.name,
        roomNumber: rooms.number,
        floorName: floors.name,
      })
      .from(locations)
      .leftJoin(rooms, eq(locations.roomId, rooms.id))
      .leftJoin(floors, eq(rooms.floorId, floors.id))
      .where(
        and(
          eq(locations.currentUserId, targetUserId),
          eq(locations.active, true),
          params.unitId ? eq(locations.unitId, params.unitId) : sql`TRUE`
        )
      )
      .limit(1)

    if (userLoc && (userLoc.roomName || userLoc.roomNumber)) {
      return {
        roomId: userLoc.roomId || null,
        roomName: userLoc.roomName || null,
        roomNumber: userLoc.roomNumber || null,
        floorName: userLoc.floorName || null,
      }
    }
  }

  // 3. Herda a sala e andar vinculado ao Serviço da senha
  if (params.serviceRoomId) {
    const [svcRoom] = await db
      .select({
        id: rooms.id,
        roomName: rooms.name,
        roomNumber: rooms.number,
        floorName: floors.name,
      })
      .from(rooms)
      .leftJoin(floors, eq(rooms.floorId, floors.id))
      .where(eq(rooms.id, params.serviceRoomId))
      .limit(1)

    if (svcRoom) {
      return {
        roomId: svcRoom.id,
        roomName: svcRoom.roomName || null,
        roomNumber: svcRoom.roomNumber || null,
        floorName: svcRoom.floorName || null,
      }
    }
  }

  return { roomId: null, roomName: null, roomNumber: null, floorName: null }
}

/**
 * Intercala senhas em espera conforme a regra de ciclo 1:1:1 (Urgência -> Prioritário -> Convencional).
 * Garante que a primeira senha do resultado seja a próxima a ser chamada.
 */
function interleaveWaitingTickets<T extends { priorityWeight: number; createdAt: Date }>(
  ticketsList: T[],
  lastWeight?: number
): T[] {
  if (ticketsList.length <= 1) return ticketsList

  // Separa em buckets por peso de prioridade, preservando a ordem cronológica de chegada
  const buckets = new Map<number, T[]>()
  for (const t of ticketsList) {
    if (!buckets.has(t.priorityWeight)) {
      buckets.set(t.priorityWeight, [])
    }
    buckets.get(t.priorityWeight)!.push(t)
  }

  // Pesos disponíveis entre as senhas aguardando ordenados decrescentes
  const availableWeights = Array.from(buckets.keys()).sort((a, b) => b - a)
  if (availableWeights.length <= 1) return ticketsList

  // Ciclo base padrão (3 Urgência, 2 Prioritário, 1 Convencional) + qualquer peso adicional existente
  const cycleOrder = [3, 2, 1]
  const fullWeights = Array.from(new Set([...cycleOrder, ...availableWeights]))

  let currentLast = lastWeight
  const result: T[] = []
  const total = ticketsList.length

  while (result.length < total) {
    // Determina a sequência circular de busca a partir do último peso chamado
    let searchSequence: number[] = []
    if (currentLast === undefined) {
      searchSequence = [...fullWeights]
    } else {
      const idx = fullWeights.indexOf(currentLast)
      if (idx === -1) {
        searchSequence = [...fullWeights]
      } else {
        searchSequence = [
          ...fullWeights.slice(idx + 1),
          ...fullWeights.slice(0, idx + 1),
        ]
      }
    }

    // Seleciona a primeira categoria do ciclo que possui senha aguardando
    let picked = false
    for (const w of searchSequence) {
      const bucket = buckets.get(w)
      if (bucket && bucket.length > 0) {
        const item = bucket.shift()!
        result.push(item)
        currentLast = w
        picked = true
        break
      }
    }

    if (!picked) {
      // Fallback de segurança se nenhuma regra casar
      for (const bucket of buckets.values()) {
        if (bucket.length > 0) {
          const item = bucket.shift()!
          result.push(item)
          currentLast = item.priorityWeight
          break
        }
      }
    }
  }

  return result
}

/**
 * Atendente chama a próxima senha da fila (por Prioridade Estrita ou Intercalado 1-Urgência/1-Prioritário/1-Convencional).
 */
export async function callNextTicket(params: {
  unitId: string
  locationId: string
  userId?: string
  serviceIds?: string[]
  orderMode?: 'PRIORITY' | 'INTERLEAVED'
}) {
  const sessionUser = await requireAuth(['ADMIN', 'ATTENDANT'])
  const effectiveUserId = sessionUser.id

  // 0. Garante que não há atendimento em andamento ou chamado neste guichê/posto
  const [existingActive] = await db
    .select({
      id: tickets.id,
      formattedTicket: tickets.formattedTicket,
      status: tickets.status,
    })
    .from(tickets)
    .where(
      and(
        eq(tickets.unitId, params.unitId),
        eq(tickets.locationId, params.locationId),
        inArray(tickets.status, ['CALLED', 'IN_PROGRESS'])
      )
    )
    .limit(1)

  if (existingActive) {
    return {
      success: false,
      message: `A senha ${existingActive.formattedTicket} já está em atendimento neste posto. Finalize-a ou marque como 'Não Veio' antes de chamar a próxima.`,
    }
  }

  // 1. Carrega dados da unidade para obter configurações de atendimento
  const [unitRecord] = await db
    .select({ metadata: units.metadata })
    .from(units)
    .where(eq(units.id, params.unitId))
    .limit(1)

  // 1.1 Identifica serviços elegíveis para este atendente e posto
  const eligibleData = await getAttendantEligibleServices({
    unitId: params.unitId,
    locationId: params.locationId,
    userId: effectiveUserId,
  })
  const eligibleServiceIds = eligibleData.eligibleServices.map((s) => s.id)

  if (eligibleServiceIds.length === 0) {
    return {
      success: false,
      message: 'Nenhum serviço elegível para o seu posto de atendimento no momento.',
    }
  }

  const allowedServiceIds = params.serviceIds && params.serviceIds.length > 0
    ? params.serviceIds.filter((id) => eligibleServiceIds.includes(id))
    : eligibleServiceIds

  if (allowedServiceIds.length === 0) {
    return {
      success: false,
      message: 'Você não possui permissão para chamar os serviços especificados.',
    }
  }

  const meta = (unitRecord?.metadata as any) || {}
  const attendanceConfig = meta.attendanceConfig || {}
  // A configuração da unidade salva no banco de dados é a autoridade primária
  const effectiveMode: 'PRIORITY' | 'INTERLEAVED' =
    attendanceConfig.defaultOrderMode || params.orderMode || 'PRIORITY'

  // Busca as senhas aguardando elegíveis ordenadas cronologicamente
  const waitingCandidates = await db
    .select({
      id: tickets.id,
      priorityWeight: priorities.weight,
      createdAt: tickets.createdAt,
    })
    .from(tickets)
    .innerJoin(services, eq(tickets.serviceId, services.id))
    .innerJoin(priorities, eq(tickets.priorityId, priorities.id))
    .where(
      and(
        eq(tickets.unitId, params.unitId),
        eq(tickets.status, 'ISSUED'),
        inArray(tickets.serviceId, allowedServiceIds),
        or(
          isNull(services.userId),
          params.userId ? eq(services.userId, params.userId) : sql`FALSE`
        )
      )
    )
    .orderBy(asc(tickets.createdAt))
    .limit(100)

  if (waitingCandidates.length === 0) {
    return { success: false, message: 'Nenhuma senha aguardando na fila.' }
  }

  let orderedCandidates = waitingCandidates

  if (effectiveMode === 'INTERLEAVED') {
    // Identifica o peso da última senha chamada na unidade (via banco atômico de tickets)
    let lastWeight = meta.lastCalledPriorityWeight as number | undefined
    if (lastWeight === undefined) {
      const [lastCalledTicket] = await db
        .select({ priorityWeight: priorities.weight })
        .from(tickets)
        .innerJoin(priorities, eq(tickets.priorityId, priorities.id))
        .where(
          and(
            eq(tickets.unitId, params.unitId),
            inArray(tickets.status, ['CALLED', 'IN_PROGRESS', 'FINISHED'])
          )
        )
        .orderBy(desc(tickets.calledAt), desc(tickets.createdAt))
        .limit(1)

      if (lastCalledTicket) {
        lastWeight = lastCalledTicket.priorityWeight
      }
    }

    orderedCandidates = interleaveWaitingTickets(waitingCandidates, lastWeight)
  } else {
    // Modo Prioridade Estrita: Urgência > Prioritário > Convencional, desempate por horário de emissão
    orderedCandidates = [...waitingCandidates].sort(
      (a, b) =>
        b.priorityWeight - a.priorityWeight ||
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    )
  }

  let nextItem: any = null

  // Tenta bloquear concorrentemente a primeira ficha válida da ordem selecionada
  for (const candidate of orderedCandidates) {
    const [item] = await db
      .select({
        ticket: tickets,
        service: services,
        priority: priorities,
      })
      .from(tickets)
      .innerJoin(services, eq(tickets.serviceId, services.id))
      .innerJoin(priorities, eq(tickets.priorityId, priorities.id))
      .where(and(eq(tickets.id, candidate.id), eq(tickets.status, 'ISSUED')))
      .limit(1)
      .for('update', { of: tickets, skipLocked: true })

    if (item) {
      nextItem = item
      if (effectiveMode === 'INTERLEAVED') {
        const updatedMeta = { ...meta, lastCalledPriorityWeight: item.priority.weight }
        await db.update(units).set({ metadata: updatedMeta }).where(eq(units.id, params.unitId))
      }
      break
    }
  }

  if (!nextItem) {
    return { success: false, message: 'Nenhuma senha aguardando na fila.' }
  }

  // 2. Obter informações do local/guichê com cascata de sala e andar
  const [location] = await db
    .select({
      id: locations.id,
      name: locations.name,
      number: locations.number,
      roomId: locations.roomId,
      roomName: rooms.name,
      roomNumber: rooms.number,
      floorName: floors.name,
    })
    .from(locations)
    .leftJoin(rooms, eq(locations.roomId, rooms.id))
    .leftJoin(floors, eq(rooms.floorId, floors.id))
    .where(eq(locations.id, params.locationId))
    .limit(1)

  const calledAt = new Date()

  // 3. Atualizar o status do ticket para CALLED e definir broadcastStatus como WAITING
  const [updatedTicket] = await db
    .update(tickets)
    .set({
      status: 'CALLED',
      locationId: params.locationId,
      userId: effectiveUserId,
      calledAt,
      metadata: sql`jsonb_set(COALESCE(${tickets.metadata}, '{}'::jsonb), '{broadcastStatus}', '"WAITING"'::jsonb)`,
    })
    .where(eq(tickets.id, nextItem.ticket.id))
    .returning()

  // 4. Gerar fala naturalizada para o painel com as configurações da unidade em cascata
  const speechConfig = meta.speechConfig
  const roomPrefix = speechConfig?.roomPrefix
  const effectiveLocation = await resolveEffectiveRoomAndFloor({
    locationRoomId: location?.roomId,
    locationRoomName: location?.roomName,
    locationRoomNumber: location?.roomNumber,
    locationFloorName: location?.floorName,
    serviceRoomId: nextItem?.service?.roomId,
    serviceUserId: nextItem?.service?.userId,
    callingUserId: effectiveUserId,
    unitId: params.unitId,
  })

  const locCascade = formatLocationCascade(
    effectiveLocation.floorName,
    effectiveLocation.roomName,
    effectiveLocation.roomNumber,
    location?.name,
    location?.number,
    roomPrefix
  )

  const speech = buildTicketAnnouncement(
    {
      ticketPrefix: updatedTicket.ticketPrefix,
      ticketNumber: updatedTicket.ticketNumber,
      formattedTicket: updatedTicket.formattedTicket,
      locationName: location?.name,
      locationNumber: location?.number,
      floorName: effectiveLocation.floorName,
      roomName: effectiveLocation.roomName,
      roomNumber: effectiveLocation.roomNumber,
      roomPrefix,
      customerName: updatedTicket.customerName,
      priorityName: nextItem.priority.name,
    },
    speechConfig
  )

  console.log('[Chamada Painel] Chamada de senha emitida:', {
    ticket: updatedTicket.formattedTicket,
    mesa: `${location?.name} ${location?.number}`,
    andar: effectiveLocation.floorName,
    sala: locCascade.roomFormatted || effectiveLocation.roomName,
  })

  const publicTicket = buildPublicPanelTicketPayload({
    ticket: updatedTicket,
    serviceName: nextItem.service.name,
    priorityName: nextItem.priority.name,
    priorityColor: nextItem.priority.colorHex,
    locationName: locCascade.formatted,
    locationPlace: locCascade.place,
    locationShort: locCascade.short,
    floorName: effectiveLocation.floorName,
    roomName: locCascade.roomFormatted || effectiveLocation.roomName,
    roomNumber: effectiveLocation.roomNumber,
    speechConfig,
  })

  const publicPayload = {
    ticket: publicTicket,
    speech,
  }

  // 5. Notificar Painel de TV (dados minimizados/LGPD) e Atendentes autenticados via Redis SSE
  await Promise.all([
    publishPanelEvent(params.unitId, {
      type: 'TICKET_CALLED',
      timestamp: calledAt.toISOString(),
      payload: publicPayload,
    }),
    publishAttendantEvent(params.unitId, {
      type: 'TICKET_CALLED',
      timestamp: calledAt.toISOString(),
      payload: {
        ticketId: updatedTicket.id,
        formattedTicket: updatedTicket.formattedTicket,
        serviceId: updatedTicket.serviceId,
      },
    }),
  ])

  const attendantPayload = {
    ticket: {
      ...publicTicket,
      customerName: updatedTicket.customerName,
      status: updatedTicket.status,
      metadata: updatedTicket.metadata,
    },
    speech,
  }

  return { success: true, data: attendantPayload }
}

/**
 * Atendente chama uma senha específica selecionada na fila de espera (chamada avulsa).
 */
export async function callSpecificTicket(params: {
  ticketId: string
  unitId: string
  locationId: string
  userId?: string
}) {
  const sessionUser = await requireAuth(['ADMIN', 'ATTENDANT'])
  const effectiveUserId = sessionUser.id

  // 0. Garante que não há atendimento em andamento ou chamado neste guichê/posto
  const [existingActive] = await db
    .select({
      id: tickets.id,
      formattedTicket: tickets.formattedTicket,
      status: tickets.status,
    })
    .from(tickets)
    .where(
      and(
        eq(tickets.unitId, params.unitId),
        eq(tickets.locationId, params.locationId),
        inArray(tickets.status, ['CALLED', 'IN_PROGRESS'])
      )
    )
    .limit(1)

  if (existingActive) {
    return {
      success: false,
      message: `A senha ${existingActive.formattedTicket} já está em atendimento neste posto. Finalize-a ou marque como 'Não Veio' antes de chamar outra senha.`,
    }
  }

  const [targetItem] = await db
    .select({
      ticket: tickets,
      service: services,
      priority: priorities,
    })
    .from(tickets)
    .innerJoin(services, eq(tickets.serviceId, services.id))
    .innerJoin(priorities, eq(tickets.priorityId, priorities.id))
    .where(
      and(
        eq(tickets.id, params.ticketId),
        eq(tickets.unitId, params.unitId),
        eq(tickets.status, 'ISSUED')
      )
    )
    .limit(1)

  if (!targetItem) {
    return { success: false, message: 'Esta senha não está mais disponível na fila.' }
  }

  // Validação: se o serviço for restrito a um atendente específico, apenas ele pode chamar
  if (targetItem.service.userId && targetItem.service.userId !== effectiveUserId) {
    return {
      success: false,
      message: 'Esta senha pertence a um serviço exclusivo de outro atendente e só pode ser chamada por ele.',
    }
  }

  const [location] = await db
    .select({
      id: locations.id,
      name: locations.name,
      number: locations.number,
      roomId: locations.roomId,
      roomName: rooms.name,
      roomNumber: rooms.number,
      floorName: floors.name,
    })
    .from(locations)
    .leftJoin(rooms, eq(locations.roomId, rooms.id))
    .leftJoin(floors, eq(rooms.floorId, floors.id))
    .where(eq(locations.id, params.locationId))
    .limit(1)

  const calledAt = new Date()

  const [updatedTicket] = await db
    .update(tickets)
    .set({
      status: 'CALLED',
      locationId: params.locationId,
      userId: effectiveUserId,
      calledAt,
      metadata: sql`jsonb_set(COALESCE(${tickets.metadata}, '{}'::jsonb), '{broadcastStatus}', '"WAITING"'::jsonb)`,
    })
    .where(eq(tickets.id, targetItem.ticket.id))
    .returning()

  const [unitRecord] = await db
    .select({ metadata: units.metadata })
    .from(units)
    .where(eq(units.id, params.unitId))
    .limit(1)

  const meta = (unitRecord?.metadata as any) || {}
  const speechConfig = meta.speechConfig
  const roomPrefix = speechConfig?.roomPrefix
  const effectiveLocation = await resolveEffectiveRoomAndFloor({
    locationRoomId: location?.roomId,
    locationRoomName: location?.roomName,
    locationRoomNumber: location?.roomNumber,
    locationFloorName: location?.floorName,
    serviceRoomId: targetItem?.service?.roomId,
    serviceUserId: targetItem?.service?.userId,
    callingUserId: effectiveUserId,
    unitId: params.unitId,
  })

  const locCascade = formatLocationCascade(
    effectiveLocation.floorName,
    effectiveLocation.roomName,
    effectiveLocation.roomNumber,
    location?.name,
    location?.number,
    roomPrefix
  )

  const speech = buildTicketAnnouncement(
    {
      ticketPrefix: updatedTicket.ticketPrefix,
      ticketNumber: updatedTicket.ticketNumber,
      formattedTicket: updatedTicket.formattedTicket,
      locationName: location?.name,
      locationNumber: location?.number,
      floorName: effectiveLocation.floorName,
      roomName: effectiveLocation.roomName,
      roomNumber: effectiveLocation.roomNumber,
      roomPrefix,
      customerName: updatedTicket.customerName,
      priorityName: targetItem.priority.name,
    },
    speechConfig
  )

  console.log('[Chamada Painel] Chamada avulsa:', {
    ticket: updatedTicket.formattedTicket,
    mesa: `${location?.name} ${location?.number}`,
    andar: effectiveLocation.floorName,
    sala: locCascade.roomFormatted || effectiveLocation.roomName,
  })

  const publicTicket = buildPublicPanelTicketPayload({
    ticket: updatedTicket,
    serviceName: targetItem.service.name,
    priorityName: targetItem.priority.name,
    priorityColor: targetItem.priority.colorHex,
    locationName: locCascade.formatted,
    locationPlace: locCascade.place,
    locationShort: locCascade.short,
    floorName: effectiveLocation.floorName,
    roomName: locCascade.roomFormatted || effectiveLocation.roomName,
    roomNumber: effectiveLocation.roomNumber,
    speechConfig,
  })

  const publicPayload = {
    ticket: publicTicket,
    speech,
  }

  await Promise.all([
    publishPanelEvent(params.unitId, {
      type: 'TICKET_CALLED',
      timestamp: calledAt.toISOString(),
      payload: publicPayload,
    }),
    publishAttendantEvent(params.unitId, {
      type: 'TICKET_CALLED',
      timestamp: calledAt.toISOString(),
      payload: {
        ticketId: updatedTicket.id,
        formattedTicket: updatedTicket.formattedTicket,
        serviceId: updatedTicket.serviceId,
      },
    }),
  ])

  const attendantPayload = {
    ticket: {
      ...publicTicket,
      customerName: updatedTicket.customerName,
      status: updatedTicket.status,
      metadata: updatedTicket.metadata,
    },
    speech,
  }

  return { success: true, data: attendantPayload }
}

/**
 * Rechamar a mesma senha no painel da TV e executar a voz novamente.
 */
export async function recallTicket(ticketId: string, unitId: string) {
  await requireAuth(['ADMIN', 'ATTENDANT'])

  const [item] = await db
    .select({
      ticket: tickets,
      service: services,
      priority: priorities,
      location: locations,
      roomName: rooms.name,
      roomNumber: rooms.number,
      floorName: floors.name,
    })
    .from(tickets)
    .innerJoin(services, eq(tickets.serviceId, services.id))
    .innerJoin(priorities, eq(tickets.priorityId, priorities.id))
    .leftJoin(locations, eq(tickets.locationId, locations.id))
    .leftJoin(rooms, eq(locations.roomId, rooms.id))
    .leftJoin(floors, eq(rooms.floorId, floors.id))
    .where(and(eq(tickets.id, ticketId), eq(tickets.unitId, unitId)))
    .limit(1)

  if (!item) return { success: false, message: 'Senha não encontrada.' }

  const [unitRecord] = await db
    .select({ metadata: units.metadata })
    .from(units)
    .where(eq(units.id, unitId))
    .limit(1)

  const speechConfig = (unitRecord?.metadata as any)?.speechConfig
  const roomPrefix = speechConfig?.roomPrefix
  const effectiveLocation = await resolveEffectiveRoomAndFloor({
    locationRoomId: item.location?.roomId,
    locationRoomName: item.roomName,
    locationRoomNumber: item.roomNumber,
    locationFloorName: item.floorName,
    serviceRoomId: item.service?.roomId,
    serviceUserId: item.service?.userId,
    callingUserId: item.ticket?.userId,
    unitId,
  })

  const locCascade = formatLocationCascade(
    effectiveLocation.floorName,
    effectiveLocation.roomName,
    effectiveLocation.roomNumber,
    item.location?.name,
    item.location?.number,
    roomPrefix
  )

  const speech = buildTicketAnnouncement(
    {
      ticketPrefix: item.ticket.ticketPrefix,
      ticketNumber: item.ticket.ticketNumber,
      formattedTicket: item.ticket.formattedTicket,
      locationName: item.location?.name,
      locationNumber: item.location?.number,
      floorName: effectiveLocation.floorName,
      roomName: effectiveLocation.roomName,
      roomNumber: effectiveLocation.roomNumber,
      roomPrefix,
      customerName: item.ticket.customerName,
      priorityName: item.priority.name,
    },
    speechConfig
  )

  console.log('[Chamada Painel] Rechamar senha:', {
    ticket: item.ticket.formattedTicket,
    mesa: `${item.location?.name} ${item.location?.number}`,
    andar: effectiveLocation.floorName,
    sala: locCascade.roomFormatted || effectiveLocation.roomName,
  })

  const publicTicket = buildPublicPanelTicketPayload({
    ticket: item.ticket,
    serviceName: item.service.name,
    priorityName: item.priority.name,
    priorityColor: item.priority.colorHex,
    locationName: locCascade.formatted,
    locationPlace: locCascade.place,
    locationShort: locCascade.short,
    floorName: effectiveLocation.floorName,
    roomName: locCascade.roomFormatted || effectiveLocation.roomName,
    roomNumber: effectiveLocation.roomNumber,
    speechConfig,
  })

  const publicPayload = {
    ticket: publicTicket,
    speech,
  }

  await db
    .update(tickets)
    .set({
      metadata: sql`jsonb_set(COALESCE(${tickets.metadata}, '{}'::jsonb), '{broadcastStatus}', '"WAITING"'::jsonb)`,
    })
    .where(and(eq(tickets.id, item.ticket.id), eq(tickets.unitId, unitId)))

  await Promise.all([
    publishPanelEvent(unitId, {
      type: 'TICKET_CALLED',
      timestamp: new Date().toISOString(),
      payload: publicPayload,
    }),
    publishAttendantEvent(unitId, {
      type: 'TICKET_CALLED',
      timestamp: new Date().toISOString(),
      payload: {
        ticketId: item.ticket.id,
        formattedTicket: item.ticket.formattedTicket,
        serviceId: item.ticket.serviceId,
      },
    }),
  ])

  return { success: true, data: publicPayload }
}

/**
 * Inicia o atendimento da senha chamada.
 */
export async function startAttendance(ticketId: string) {
  const sessionUser = await requireAuth(['ADMIN', 'ATTENDANT'])

  const [existing] = await db
    .select({ id: tickets.id, userId: tickets.userId })
    .from(tickets)
    .where(eq(tickets.id, ticketId))
    .limit(1)

  if (!existing) return null
  if (sessionUser.role !== 'ADMIN' && existing.userId && existing.userId !== sessionUser.id) {
    throw new Error('Acesso negado: esta senha pertence a outro operador.')
  }

  const [ticket] = await db
    .update(tickets)
    .set({
      status: 'IN_PROGRESS',
      startedAt: new Date(),
    })
    .where(eq(tickets.id, ticketId))
    .returning()

  return ticket
}

/**
 * Finaliza ou coloca em espera o atendimento da senha.
 * Suporta seleção de serviço, resoluções (SOLVED, PENDING, UNSOLVED), observação e ficha em espera.
 */
export async function finishAttendance(
  arg1: string | {
    ticketId: string
    serviceId?: string
    resolution: 'SOLVED' | 'PENDING' | 'UNSOLVED'
    observation?: string
    holdPending?: boolean
  },
  legacyResolution: 'SOLVED' | 'PENDING' = 'SOLVED'
) {
  const sessionUser = await requireAuth(['ADMIN', 'ATTENDANT'])

  let ticketId: string
  let serviceId: string | undefined
  let resolution: 'SOLVED' | 'PENDING' | 'UNSOLVED' = 'SOLVED'
  let observation: string | undefined
  let holdPending: boolean = false

  if (typeof arg1 === 'object') {
    ticketId = arg1.ticketId
    serviceId = arg1.serviceId
    resolution = arg1.resolution
    observation = arg1.observation
    holdPending = arg1.holdPending || false
  } else {
    ticketId = arg1
    resolution = legacyResolution
  }

  const [ticket] = await db
    .select()
    .from(tickets)
    .where(eq(tickets.id, ticketId))
    .limit(1)

  if (!ticket) return null

  if (sessionUser.role !== 'ADMIN' && ticket.userId && ticket.userId !== sessionUser.id) {
    throw new Error('Acesso negado: esta senha está sob responsabilidade de outro operador.')
  }

  const now = new Date()
  const existingMeta = (ticket.metadata as any) || {}
  const updatedMeta = {
    ...existingMeta,
    observation: observation?.trim() || existingMeta.observation || null,
    resolution,
  }

  // 1. Caso o atendente coloque a ficha em espera (Pendente)
  if (holdPending) {
    const [held] = await db
      .update(tickets)
      .set({
        status: 'PENDING',
        resolution: 'PENDING',
        locationId: null, // Libera o guichê/posto imediatamente para a próxima senha
        metadata: {
          ...updatedMeta,
          pendingAt: now.toISOString(),
        },
      })
      .where(eq(tickets.id, ticketId))
      .returning()

    return { id: held.id, status: 'PENDING', held: true }
  }

  // 2. Conclusão definitiva (Resolvido, Não Resolvido ou Pendente finalizado)
  const finishedAt = now
  const waitTimeSeconds = ticket.calledAt
    ? Math.floor((ticket.calledAt.getTime() - ticket.createdAt.getTime()) / 1000)
    : 0
  const serviceTimeSeconds = ticket.startedAt
    ? Math.floor((finishedAt.getTime() - ticket.startedAt.getTime()) / 1000)
    : 0
  const totalTimeSeconds = Math.floor((finishedAt.getTime() - ticket.createdAt.getTime()) / 1000)

  // Grava no histórico permanente particionado
  await db.insert(ticketsHistory).values({
    id: ticket.id,
    unitId: ticket.unitId,
    serviceId: serviceId || ticket.serviceId,
    priorityId: ticket.priorityId,
    locationId: ticket.locationId,
    userId: ticket.userId,
    ticketNumber: ticket.ticketNumber,
    ticketPrefix: ticket.ticketPrefix,
    formattedTicket: ticket.formattedTicket,
    status: 'FINISHED',
    resolution,
    customerName: ticket.customerName,
    customerDoc: ticket.customerDoc,
    createdAt: ticket.createdAt,
    calledAt: ticket.calledAt,
    startedAt: ticket.startedAt,
    finishedAt,
    waitTimeSeconds,
    serviceTimeSeconds,
    totalTimeSeconds,
    metadata: updatedMeta,
  })

  // Remove da tabela de senhas ativas
  await db.delete(tickets).where(eq(tickets.id, ticketId))

  await publishAttendantEvent(ticket.unitId, {
    type: 'TICKET_FINISHED',
    timestamp: finishedAt.toISOString(),
    payload: { ticketId: ticket.id },
  })

  return { id: ticket.id, status: 'FINISHED', held: false }
}

/**
 * Marca senha como não compareceu (No-Show).
 */
export async function markNoShow(ticketId: string) {
  const sessionUser = await requireAuth(['ADMIN', 'ATTENDANT'])

  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1)
  if (!ticket) return null

  if (sessionUser.role !== 'ADMIN' && ticket.userId && ticket.userId !== sessionUser.id) {
    throw new Error('Acesso negado: esta senha está sob responsabilidade de outro operador.')
  }

  const finishedAt = new Date()
  await db.insert(ticketsHistory).values({
    id: ticket.id,
    unitId: ticket.unitId,
    serviceId: ticket.serviceId,
    priorityId: ticket.priorityId,
    locationId: ticket.locationId,
    userId: ticket.userId,
    ticketNumber: ticket.ticketNumber,
    ticketPrefix: ticket.ticketPrefix,
    formattedTicket: ticket.formattedTicket,
    status: 'NO_SHOW',
    resolution: 'PENDING',
    customerName: ticket.customerName,
    customerDoc: ticket.customerDoc,
    createdAt: ticket.createdAt,
    calledAt: ticket.calledAt,
    finishedAt,
    metadata: ticket.metadata,
  })

  await db.delete(tickets).where(eq(tickets.id, ticketId))

  await publishAttendantEvent(ticket.unitId, {
    type: 'TICKET_FINISHED',
    timestamp: finishedAt.toISOString(),
    payload: { ticketId: ticket.id },
  })

  return { id: ticket.id, status: 'NO_SHOW' }
}

/**
 * Obtém os dados iniciais para carregar o painel da TV.
 * Suporta filtragem por serviços específicos caso a tela seja de um setor determinado.
 */
export async function getPanelInitialData(unitId: string, serviceIds?: string[]) {
  // 1. Dados da Unidade
  const [unit] = await db
    .select()
    .from(units)
    .where(eq(units.id, unitId))
    .limit(1)

  if (!unit) {
    return {
      unit: null,
      allServices: [],
      currentTicket: null,
      history: [],
    }
  }

  const attendanceConfig = (unit.metadata as any)?.attendanceConfig
  const autoResetEnabled = attendanceConfig?.autoResetEnabled ?? true
  const autoResetTime = autoResetEnabled ? (attendanceConfig?.autoResetTime || '00:00') : '00:00'
  const timeZone = unit.timezone || 'America/Sao_Paulo'
  const cycleStart = getOperationalCycleStart(autoResetTime, timeZone)

  // 1.1 Lista de serviços ativos da unidade (para configuração do painel)
  const allServices = await db
    .select({
      id: services.id,
      name: services.name,
      prefix: services.prefix,
    })
    .from(services)
    .where(and(eq(services.unitId, unitId), eq(services.active, true)))
    .orderBy(asc(services.name))

  // 1.2 Mapa de salas e andares da unidade para fallback rápido caso o guichê não tenha sala direta
  const unitRoomsWithFloors = await db
    .select({
      roomId: rooms.id,
      roomName: rooms.name,
      roomNumber: rooms.number,
      floorName: floors.name,
    })
    .from(rooms)
    .leftJoin(floors, eq(rooms.floorId, floors.id))
    .where(eq(rooms.unitId, unitId))

  const roomMap = new Map(unitRoomsWithFloors.map((r) => [r.roomId, r]))

  // 1.2.1 Mapa de lotação dos atendentes da unidade
  const unitLocationsWithAttendants = await db
    .select({
      currentUserId: locations.currentUserId,
      roomId: locations.roomId,
    })
    .from(locations)
    .where(and(eq(locations.unitId, unitId), eq(locations.active, true), isNotNull(locations.currentUserId)))

  const attendantRoomMap = new Map(
    unitLocationsWithAttendants
      .filter((l) => l.currentUserId && l.roomId)
      .map((l) => [l.currentUserId!, roomMap.get(l.roomId!)])
  )

  const validServiceIds = Array.isArray(serviceIds) && serviceIds.length > 0 ? serviceIds : null

  // 1.3 Limpeza de senhas em atendimento/chamadas de ciclos anteriores para iniciar o painel limpo
  const staleActiveTickets = await db
    .select()
    .from(tickets)
    .where(
      and(
        eq(tickets.unitId, unitId),
        inArray(tickets.status, ['CALLED', 'IN_PROGRESS']),
        lt(tickets.calledAt, cycleStart)
      )
    )

  if (staleActiveTickets.length > 0) {
    const now = new Date()
    const historyRows = staleActiveTickets.map((t) => ({
      id: t.id,
      unitId: t.unitId,
      serviceId: t.serviceId,
      priorityId: t.priorityId,
      locationId: t.locationId,
      userId: t.userId,
      ticketNumber: t.ticketNumber,
      ticketPrefix: t.ticketPrefix,
      formattedTicket: t.formattedTicket,
      status: 'FINISHED',
      resolution: 'UNSOLVED',
      customerName: t.customerName,
      customerDoc: t.customerDoc,
      createdAt: t.createdAt,
      calledAt: t.calledAt,
      finishedAt: now,
      metadata: {
        ...(t.metadata as any),
        finishedReason: 'Auto-finalizado na virada do ciclo diário para painel limpo',
        finishedAt: now.toISOString(),
      },
    }))
    await db.insert(ticketsHistory).values(historyRows).catch(() => {})
    await db.delete(tickets).where(inArray(tickets.id, staleActiveTickets.map((t) => t.id))).catch(() => {})
  }

  // 1.4 Se configurado, arquiva também senhas emitidas e não atendidas do dia anterior
  if (attendanceConfig?.autoResetClearQueue) {
    const staleWaiting = await db
      .select()
      .from(tickets)
      .where(
        and(
          eq(tickets.unitId, unitId),
          eq(tickets.status, 'ISSUED'),
          lt(tickets.createdAt, cycleStart)
        )
      )

    if (staleWaiting.length > 0) {
      const now = new Date()
      const historyRows = staleWaiting.map((t) => ({
        id: t.id,
        unitId: t.unitId,
        serviceId: t.serviceId,
        priorityId: t.priorityId,
        locationId: t.locationId,
        userId: t.userId,
        ticketNumber: t.ticketNumber,
        ticketPrefix: t.ticketPrefix,
        formattedTicket: t.formattedTicket,
        status: 'CANCELLED',
        resolution: 'UNSOLVED',
        customerName: t.customerName,
        customerDoc: t.customerDoc,
        createdAt: t.createdAt,
        finishedAt: now,
        metadata: {
          ...(t.metadata as any),
          cancelledReason: 'Fila arquivada automaticamente na virada do ciclo diário',
          cancelledAt: now.toISOString(),
        },
      }))
      await db.insert(ticketsHistory).values(historyRows).catch(() => {})
      await db.delete(tickets).where(inArray(tickets.id, staleWaiting.map((t) => t.id))).catch(() => {})
    }
  }

  // 2. Senhas ativas no momento (somente chamadas no ciclo operacional atual)
  const activeConditions = [
    eq(tickets.unitId, unitId),
    inArray(tickets.status, ['CALLED', 'IN_PROGRESS']),
    gte(tickets.calledAt, cycleStart),
  ]
  if (validServiceIds) {
    activeConditions.push(inArray(tickets.serviceId, validServiceIds))
  }

  const activeTickets = await db
    .select({
      id: tickets.id,
      serviceId: tickets.serviceId,
      serviceRoomId: services.roomId,
      serviceUserId: services.userId,
      ticketUserId: tickets.userId,
      ticketPrefix: tickets.ticketPrefix,
      ticketNumber: tickets.ticketNumber,
      formattedTicket: tickets.formattedTicket,
      customerName: tickets.customerName,
      status: tickets.status,
      calledAt: tickets.calledAt,
      serviceName: services.name,
      priorityName: priorities.name,
      priorityColor: priorities.colorHex,
      locationName: locations.name,
      locationNumber: locations.number,
      roomName: rooms.name,
      roomNumber: rooms.number,
      floorName: floors.name,
    })
    .from(tickets)
    .innerJoin(services, eq(tickets.serviceId, services.id))
    .innerJoin(priorities, eq(tickets.priorityId, priorities.id))
    .leftJoin(locations, eq(tickets.locationId, locations.id))
    .leftJoin(rooms, eq(locations.roomId, rooms.id))
    .leftJoin(floors, eq(rooms.floorId, floors.id))
    .where(and(...activeConditions))
    .orderBy(desc(tickets.calledAt))
    .limit(15)

  // 3. Chamadas anteriores concluídas recentemente (somente chamadas no ciclo operacional atual)
  const historyConditions = [
    eq(ticketsHistory.unitId, unitId),
    sql`${ticketsHistory.calledAt} IS NOT NULL`,
    gte(ticketsHistory.calledAt, cycleStart),
  ]
  if (validServiceIds) {
    historyConditions.push(inArray(ticketsHistory.serviceId, validServiceIds))
  }

  const recentFinished = await db
    .select({
      id: ticketsHistory.id,
      serviceId: ticketsHistory.serviceId,
      serviceRoomId: services.roomId,
      serviceUserId: services.userId,
      ticketUserId: ticketsHistory.userId,
      ticketPrefix: ticketsHistory.ticketPrefix,
      ticketNumber: ticketsHistory.ticketNumber,
      formattedTicket: ticketsHistory.formattedTicket,
      customerName: ticketsHistory.customerName,
      status: ticketsHistory.status,
      calledAt: ticketsHistory.calledAt,
      serviceName: services.name,
      priorityName: priorities.name,
      priorityColor: priorities.colorHex,
      locationName: locations.name,
      locationNumber: locations.number,
      roomName: rooms.name,
      roomNumber: rooms.number,
      floorName: floors.name,
    })
    .from(ticketsHistory)
    .innerJoin(services, eq(ticketsHistory.serviceId, services.id))
    .innerJoin(priorities, eq(ticketsHistory.priorityId, priorities.id))
    .leftJoin(locations, eq(ticketsHistory.locationId, locations.id))
    .leftJoin(rooms, eq(locations.roomId, rooms.id))
    .leftJoin(floors, eq(rooms.floorId, floors.id))
    .where(and(...historyConditions))
    .orderBy(desc(ticketsHistory.calledAt))
    .limit(15)

  const current = activeTickets[0] || (recentFinished.length > 0 ? recentFinished[0] : null)

  // Candidatos ao histórico combinando ativos e finalizados do ciclo corrente
  const rawHistoryCandidates = [
    ...activeTickets.slice(activeTickets[0] ? 1 : 0),
    ...recentFinished.slice(!activeTickets[0] && recentFinished[0] ? 1 : 0),
  ]

  // Ordena decrescente por horário em que foram chamadas
  rawHistoryCandidates.sort((a, b) => {
    const timeA = a.calledAt ? new Date(a.calledAt).getTime() : 0
    const timeB = b.calledAt ? new Date(b.calledAt).getTime() : 0
    return timeB - timeA
  })

  // Deduplica rigorosamente por formattedTicket e id, e garante que o current não se repita
  const seenKeys = new Set<string>()
  if (current) {
    seenKeys.add(current.id)
    seenKeys.add(current.formattedTicket)
  }

  const speechConfig = (unit.metadata as any)?.speechConfig
  const roomPrefix = speechConfig?.roomPrefix

  const history = rawHistoryCandidates
    .filter((t) => {
      if (seenKeys.has(t.id) || seenKeys.has(t.formattedTicket)) {
        return false
      }
      seenKeys.add(t.id)
      seenKeys.add(t.formattedTicket)
      return true
    })
    .slice(0, 8)
    .map((t) => {
      const fallbackRoom =
        (t.serviceUserId ? attendantRoomMap.get(t.serviceUserId) : null) ||
        (t.ticketUserId ? attendantRoomMap.get(t.ticketUserId) : null) ||
        (t.serviceRoomId ? roomMap.get(t.serviceRoomId) : null)
      const effectiveRoomName = t.roomName || fallbackRoom?.roomName || null
      const effectiveRoomNumber = t.roomNumber || fallbackRoom?.roomNumber || null
      const effectiveFloorName = t.floorName || fallbackRoom?.floorName || null
      const locCascade = formatLocationCascade(
        effectiveFloorName,
        effectiveRoomName,
        effectiveRoomNumber,
        t.locationName,
        t.locationNumber,
        roomPrefix
      )
      return {
        id: t.id,
        serviceId: t.serviceId,
        ticketPrefix: t.ticketPrefix,
        ticketNumber: t.ticketNumber,
        formattedTicket: t.formattedTicket,
        customerName: formatPublicCustomerName(t.customerName, speechConfig),
        status: t.status,
        calledAt: t.calledAt,
        serviceName: t.serviceName,
        priorityName: t.priorityName,
        priorityColor: t.priorityColor,
        locationFormatted: locCascade.formatted,
        locationPlace: locCascade.place,
        locationShort: locCascade.short,
        floorName: effectiveFloorName,
        roomName: locCascade.roomFormatted || effectiveRoomName,
        roomNumber: effectiveRoomNumber,
      }
    })

  let currentLocCascade = null
  let currentEffectiveRoom = null
  let currentEffectiveRoomNumber = null
  let currentEffectiveFloor = null

  if (current) {
    const fallbackRoom =
      (current.serviceUserId ? attendantRoomMap.get(current.serviceUserId) : null) ||
      (current.ticketUserId ? attendantRoomMap.get(current.ticketUserId) : null) ||
      (current.serviceRoomId ? roomMap.get(current.serviceRoomId) : null)
    currentEffectiveRoom = current.roomName || fallbackRoom?.roomName || null
    currentEffectiveRoomNumber = current.roomNumber || fallbackRoom?.roomNumber || null
    currentEffectiveFloor = current.floorName || fallbackRoom?.floorName || null
    currentLocCascade = formatLocationCascade(
      currentEffectiveFloor,
      currentEffectiveRoom,
      currentEffectiveRoomNumber,
      current.locationName,
      current.locationNumber,
      roomPrefix
    )
  }

  return {
    unit: {
      id: unit.id,
      code: unit.code,
      name: unit.name,
      subtitle: unit.subtitle,
      logoUrl: unit.logoUrl,
      timezone: unit.timezone,
      autoResetEnabled,
      autoResetTime,
      cycleStart: cycleStart.toISOString(),
    },
    allServices,
    currentTicket: current
      ? {
          id: current.id,
          serviceId: current.serviceId,
          ticketPrefix: current.ticketPrefix,
          ticketNumber: current.ticketNumber,
          formattedTicket: current.formattedTicket,
          customerName: formatPublicCustomerName(current.customerName, speechConfig),
          status: current.status,
          calledAt: current.calledAt,
          serviceName: current.serviceName,
          priorityName: current.priorityName,
          priorityColor: current.priorityColor,
          locationFormatted: currentLocCascade!.formatted,
          locationPlace: currentLocCascade!.place,
          locationShort: currentLocCascade!.short,
          floorName: currentEffectiveFloor,
          roomName: currentLocCascade!.roomFormatted || currentEffectiveRoom,
          roomNumber: currentEffectiveRoomNumber,
        }
      : null,
    history,
  }
}

/**
 * Obtém os serviços elegíveis para um guichê/atendente com base no vínculo de sala e usuário.
 */
export async function getAttendantEligibleServices(params: {
  unitId: string
  locationId?: string
  userId?: string
}) {
  const sessionUser = await requireAuth(['ADMIN', 'ATTENDANT'])
  const effectiveUserId = sessionUser.id

  let roomId: string | null = null
  if (params.locationId) {
    const [loc] = await db
      .select({ roomId: locations.roomId })
      .from(locations)
      .where(eq(locations.id, params.locationId))
      .limit(1)
    roomId = loc?.roomId || null
  }

  // Se não foi passado locationId ou o local não tinha sala definida, resolve pela lotação do usuário
  if (!roomId && effectiveUserId) {
    const [userLoc] = await db
      .select({ roomId: locations.roomId })
      .from(locations)
      .where(and(eq(locations.currentUserId, effectiveUserId), eq(locations.active, true)))
      .limit(1)
    if (userLoc?.roomId) {
      roomId = userLoc.roomId
    }
  }

  const allServices = await db
    .select({
      id: services.id,
      name: services.name,
      prefix: services.prefix,
      weight: services.weight,
      active: services.active,
      roomId: services.roomId,
      userId: services.userId,
    })
    .from(services)
    .where(and(eq(services.unitId, params.unitId), eq(services.active, true)))
    .orderBy(asc(services.name))

  const eligibleServices = allServices.filter((s) => {
    // 1. Se o serviço tem atendente exclusivo, apenas aquele atendente específico é elegível
    if (s.userId) {
      return Boolean(effectiveUserId && s.userId === effectiveUserId)
    }

    // 2. Se o atendente está alocado em uma SALA ESPECÍFICA:
    if (roomId) {
      // É elegível para os serviços atribuídos diretamente a esta sala
      if (s.roomId === roomId) return true

      // Se o serviço pertence a outra sala, NÃO é elegível
      if (s.roomId && s.roomId !== roomId) return false

      // Se o serviço for global (sem sala definida):
      // Verifica se a sala do atendente possui serviços específicos vinculados a ela.
      // Caso possua, ela é uma sala especializada (ex: Consultório, Odonto, Triagem)
      // e não deve ser misturada com a fila de atendimento geral da unidade.
      const roomHasSpecificServices = allServices.some((other) => other.roomId === roomId)
      if (roomHasSpecificServices) {
        return false
      }

      // Se a sala não possui nenhum serviço próprio vinculado, atende aos serviços gerais
      return !s.roomId
    }

    // 3. Se o atendente está em um posto GERAL (sem sala vinculada):
    // Atende apenas aos serviços gerais da unidade (sem sala e sem atendente exclusivo)
    return !s.roomId && !s.userId
  })

  return {
    allServices,
    eligibleServices,
    roomId,
  }
}

/**
 * Obtém o estado da fila de atendimento para a tela do atendente.
 * Retorna senhas em espera, senha ativa, fichas pendentes/on-hold e serviços elegíveis.
 */
export async function getAttendantQueueState(unitId: string, locationId?: string, _userId?: string) {
  const sessionUser = await requireAuth(['ADMIN', 'ATTENDANT'])
  const userId = sessionUser.id
  const eligibleData = await getAttendantEligibleServices({ unitId, locationId, userId })
  const eligibleServiceIds = eligibleData.eligibleServices.map((s) => s.id)

  const [waitingListRaw, waitingCountRecord, currentActive, pendingList, [unitRecord]] = await Promise.all([
    eligibleServiceIds.length > 0
      ? db
          .select({
            id: tickets.id,
            formattedTicket: tickets.formattedTicket,
            ticketPrefix: tickets.ticketPrefix,
            ticketNumber: tickets.ticketNumber,
            customerName: tickets.customerName,
            createdAt: tickets.createdAt,
            serviceId: services.id,
            serviceName: services.name,
            priorityName: priorities.name,
            priorityWeight: priorities.weight,
            priorityColor: priorities.colorHex,
          })
          .from(tickets)
          .innerJoin(services, eq(tickets.serviceId, services.id))
          .innerJoin(priorities, eq(tickets.priorityId, priorities.id))
          .where(
            and(
              eq(tickets.unitId, unitId),
              eq(tickets.status, 'ISSUED'),
              inArray(tickets.serviceId, eligibleServiceIds),
              or(
                isNull(services.userId),
                userId ? eq(services.userId, userId) : sql`FALSE`
              )
            )
          )
          .orderBy(asc(tickets.createdAt))
          .limit(50)
      : Promise.resolve([]),

    // Contagem agregada total de pessoas na fila do posto/sala (sem limitação de paginação)
    eligibleServiceIds.length > 0
      ? db
          .select({ count: sql<number>`count(*)::int` })
          .from(tickets)
          .innerJoin(services, eq(tickets.serviceId, services.id))
          .where(
            and(
              eq(tickets.unitId, unitId),
              eq(tickets.status, 'ISSUED'),
              inArray(tickets.serviceId, eligibleServiceIds),
              or(
                isNull(services.userId),
                userId ? eq(services.userId, userId) : sql`FALSE`
              )
            )
          )
      : Promise.resolve([{ count: 0 }]),

    locationId
      ? db
          .select({
            id: tickets.id,
            formattedTicket: tickets.formattedTicket,
            ticketPrefix: tickets.ticketPrefix,
            ticketNumber: tickets.ticketNumber,
            customerName: tickets.customerName,
            status: tickets.status,
            calledAt: tickets.calledAt,
            startedAt: tickets.startedAt,
            serviceId: services.id,
            serviceName: services.name,
            priorityName: priorities.name,
            priorityColor: priorities.colorHex,
            locationName: locations.name,
            locationNumber: locations.number,
            metadata: tickets.metadata,
          })
          .from(tickets)
          .innerJoin(services, eq(tickets.serviceId, services.id))
          .innerJoin(priorities, eq(tickets.priorityId, priorities.id))
          .leftJoin(locations, eq(tickets.locationId, locations.id))
          .where(and(eq(tickets.unitId, unitId), eq(tickets.locationId, locationId), inArray(tickets.status, ['CALLED', 'IN_PROGRESS'])))
          .limit(1)
      : Promise.resolve([]),

    db
      .select({
        id: tickets.id,
        formattedTicket: tickets.formattedTicket,
        ticketPrefix: tickets.ticketPrefix,
        ticketNumber: tickets.ticketNumber,
        customerName: tickets.customerName,
        customerDoc: tickets.customerDoc,
        status: tickets.status,
        resolution: tickets.resolution,
        createdAt: tickets.createdAt,
        calledAt: tickets.calledAt,
        startedAt: tickets.startedAt,
        serviceId: services.id,
        serviceName: services.name,
        priorityName: priorities.name,
        priorityColor: priorities.colorHex,
        metadata: tickets.metadata,
      })
      .from(tickets)
      .innerJoin(services, eq(tickets.serviceId, services.id))
      .innerJoin(priorities, eq(tickets.priorityId, priorities.id))
      .where(and(eq(tickets.unitId, unitId), eq(tickets.status, 'PENDING')))
      .orderBy(desc(tickets.createdAt))
      .limit(20),

    db.select({ metadata: units.metadata }).from(units).where(eq(units.id, unitId)).limit(1),
  ])

  const meta = (unitRecord?.metadata as any) || {}
  const cfg = meta.attendanceConfig || {}
  const attendanceConfig = {
    defaultOrderMode: (cfg.defaultOrderMode as 'PRIORITY' | 'INTERLEAVED') || 'PRIORITY',
    allowManualQueueSelection: cfg.allowManualQueueSelection ?? true,
    autoResetEnabled: cfg.autoResetEnabled ?? true,
    autoResetTime: cfg.autoResetTime || '00:00',
    autoResetClearQueue: cfg.autoResetClearQueue ?? false,
    lastManualResetAt: cfg.lastManualResetAt || null,
  }

  let waitingList = waitingListRaw
  if (attendanceConfig.defaultOrderMode === 'INTERLEAVED') {
    const lastWeight = meta.lastCalledPriorityWeight as number | undefined
    waitingList = interleaveWaitingTickets(waitingListRaw, lastWeight).slice(0, 20)
  } else {
    waitingList = [...waitingListRaw]
      .sort((a, b) => b.priorityWeight - a.priorityWeight || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
      .slice(0, 20)
  }

  return {
    waiting: waitingList,
    totalWaiting: waitingCountRecord[0]?.count ?? waitingList.length,
    currentTicket: currentActive[0] || null,
    pendingTickets: pendingList,
    eligibleServices: eligibleData.eligibleServices,
    allServices: eligibleData.allServices,
    attendanceConfig,
  }
}

/**
 * Retoma o atendimento de uma ficha colocada em espera (pendente) no guichê do atendente.
 */
export async function resumePendingTicket(params: {
  ticketId: string
  unitId: string
  locationId: string
  userId?: string
}) {
  const sessionUser = await requireAuth(['ADMIN', 'ATTENDANT'])
  const effectiveUserId = sessionUser.id

  // 0. Garante que não há atendimento em andamento ou chamado neste guichê/posto
  const [existingActive] = await db
    .select({
      id: tickets.id,
      formattedTicket: tickets.formattedTicket,
      status: tickets.status,
    })
    .from(tickets)
    .where(
      and(
        eq(tickets.unitId, params.unitId),
        eq(tickets.locationId, params.locationId),
        inArray(tickets.status, ['CALLED', 'IN_PROGRESS'])
      )
    )
    .limit(1)

  if (existingActive) {
    return {
      success: false,
      message: `A senha ${existingActive.formattedTicket} já está em atendimento neste posto. Finalize-a ou marque como 'Não Veio' antes de retomar outra ficha.`,
    }
  }

  const [ticket] = await db
    .select()
    .from(tickets)
    .where(and(eq(tickets.id, params.ticketId), eq(tickets.unitId, params.unitId), eq(tickets.status, 'PENDING')))
    .limit(1)

  if (!ticket) {
    return { success: false, message: 'Ficha em espera não encontrada ou já concluída.' }
  }

  const [resumed] = await db
    .update(tickets)
    .set({
      status: 'IN_PROGRESS',
      locationId: params.locationId,
      userId: effectiveUserId,
      startedAt: ticket.startedAt || new Date(),
    })
    .where(eq(tickets.id, params.ticketId))
    .returning()

  return { success: true, ticket: resumed }
}

/**
 * Redireciona o atendimento por erro de triagem, gerando uma nova senha para outro serviço/local.
 */
export async function redirectTicket(params: {
  currentTicketId: string
  unitId: string
  targetServiceId: string
  priorityId?: number
  reason?: string
  attendantUserId?: string
}) {
  const sessionUser = await requireAuth(['ADMIN', 'ATTENDANT'])
  const effectiveUserId = sessionUser.id

  const [current] = await db
    .select()
    .from(tickets)
    .where(and(eq(tickets.id, params.currentTicketId), eq(tickets.unitId, params.unitId)))
    .limit(1)

  if (!current) {
    return { success: false, message: 'Senha atual não encontrada para redirecionamento.' }
  }

  const finishedAt = new Date()
  const reasonText = params.reason?.trim() || 'Erro na triagem'

  // Grava atendimento da senha anterior como CANCELADO para não distorcer estatísticas e relatórios do serviço/sala original
  await db.insert(ticketsHistory).values({
    id: current.id,
    unitId: current.unitId,
    serviceId: current.serviceId,
    priorityId: current.priorityId,
    locationId: current.locationId,
    userId: effectiveUserId,
    ticketNumber: current.ticketNumber,
    ticketPrefix: current.ticketPrefix,
    formattedTicket: current.formattedTicket,
    status: 'CANCELLED',
    resolution: 'CANCELLED',
    customerName: current.customerName,
    customerDoc: current.customerDoc,
    createdAt: current.createdAt,
    calledAt: current.calledAt,
    startedAt: current.startedAt,
    finishedAt,
    waitTimeSeconds: current.calledAt
      ? Math.max(0, Math.floor((current.calledAt.getTime() - current.createdAt.getTime()) / 1000))
      : 0,
    serviceTimeSeconds: 0,
    totalTimeSeconds: Math.max(0, Math.floor((finishedAt.getTime() - current.createdAt.getTime()) / 1000)),
    metadata: {
      ...(current.metadata as any),
      cancelReason: `Redirecionamento: ${reasonText}`,
      redirectReason: reasonText,
      observation: `Cancelada por redirecionamento: ${reasonText}`,
      wasRedirected: true,
      targetServiceId: params.targetServiceId,
      redirectedByUserId: effectiveUserId,
    },
  })

  // Remove senha anterior das ativas
  await db.delete(tickets).where(eq(tickets.id, current.id))

  // Notifica o cancelamento da senha anterior para os atendentes autenticados em tempo real
  await publishAttendantEvent(params.unitId, {
    type: 'TICKET_CANCELLED',
    timestamp: new Date().toISOString(),
    payload: {
      ticketId: current.id,
      formattedTicket: current.formattedTicket,
      serviceId: current.serviceId,
      reason: `Redirecionamento: ${reasonText}`,
    },
  })

  // Emite nova senha para a fila com o serviço corrigido
  const newTicket = await issueTicket({
    unitId: params.unitId,
    serviceId: params.targetServiceId,
    priorityId: params.priorityId || current.priorityId,
    customerName: current.customerName || undefined,
    customerDoc: current.customerDoc || undefined,
  })

  return {
    success: true,
    previousFormattedTicket: current.formattedTicket,
    newTicket,
  }
}

/**
 * Cancela uma senha recém-emitida diretamente na triagem ou modal de impressão
 * com justificativa obrigatória de pelo menos 8 caracteres.
 */
export async function cancelIssuedTicket(params: {
  ticketId: string
  unitId: string
  reason: string
  userId?: string
}) {
  const sessionUser = await requireAuth(['ADMIN', 'ATTENDANT', 'TRIAGE'])
  const effectiveUserId = sessionUser.id

  const reason = params.reason?.trim()
  if (!reason || reason.length < 8) {
    return {
      success: false,
      message: 'A justificativa de cancelamento é obrigatória e deve conter pelo menos 8 caracteres.',
    }
  }

  const [current] = await db
    .select()
    .from(tickets)
    .where(and(eq(tickets.id, params.ticketId), eq(tickets.unitId, params.unitId)))
    .limit(1)

  if (!current) {
    return { success: false, message: 'Senha não encontrada ou já encerrada/cancelada.' }
  }

  const finishedAt = new Date()

  await db.insert(ticketsHistory).values({
    id: current.id,
    unitId: current.unitId,
    serviceId: current.serviceId,
    priorityId: current.priorityId,
    locationId: current.locationId,
    userId: effectiveUserId,
    ticketNumber: current.ticketNumber,
    ticketPrefix: current.ticketPrefix,
    formattedTicket: current.formattedTicket,
    status: 'CANCELLED',
    resolution: 'CANCELLED',
    customerName: current.customerName,
    customerDoc: current.customerDoc,
    createdAt: current.createdAt,
    calledAt: current.calledAt,
    startedAt: current.startedAt,
    finishedAt,
    waitTimeSeconds: 0,
    serviceTimeSeconds: 0,
    totalTimeSeconds: Math.max(0, Math.floor((finishedAt.getTime() - current.createdAt.getTime()) / 1000)),
    metadata: {
      ...(current.metadata as any),
      cancelReason: reason,
      observation: `Cancelada na emissão/triagem: ${reason}`,
      cancelledAt: finishedAt.toISOString(),
      cancelledByUserId: effectiveUserId,
    },
  })

  // Remove da tabela de senhas ativas
  await db.delete(tickets).where(eq(tickets.id, current.id))

  // Notifica atendentes autenticados em tempo real
  await publishAttendantEvent(params.unitId, {
    type: 'TICKET_CANCELLED',
    timestamp: new Date().toISOString(),
    payload: {
      ticketId: current.id,
      formattedTicket: current.formattedTicket,
      serviceId: current.serviceId,
      reason,
    },
  })

  return { success: true, message: `Senha ${current.formattedTicket} cancelada com sucesso.` }
}

/**
 * Consulta o histórico de fichas atendidas com filtros por data e busca por atendente ou cidadão.
 */
export async function getAttendedTicketsHistory(params: {
  unitId: string
  date?: string
  searchQuery?: string
}) {
  await requireAuth(['ADMIN', 'ATTENDANT'])

  const [unitRec] = await db
    .select({ timezone: units.timezone })
    .from(units)
    .where(eq(units.id, params.unitId))
    .limit(1)

  const timeZone = unitRec?.timezone || 'America/Sao_Paulo'
  const targetDate = params.date || getOperationalDate('00:00', timeZone)

  const items = await db
    .select({
      id: ticketsHistory.id,
      ticketNumber: ticketsHistory.ticketNumber,
      ticketPrefix: ticketsHistory.ticketPrefix,
      formattedTicket: ticketsHistory.formattedTicket,
      status: ticketsHistory.status,
      resolution: ticketsHistory.resolution,
      customerName: ticketsHistory.customerName,
      customerDoc: ticketsHistory.customerDoc,
      createdAt: ticketsHistory.createdAt,
      calledAt: ticketsHistory.calledAt,
      startedAt: ticketsHistory.startedAt,
      finishedAt: ticketsHistory.finishedAt,
      waitTimeSeconds: ticketsHistory.waitTimeSeconds,
      serviceTimeSeconds: ticketsHistory.serviceTimeSeconds,
      totalTimeSeconds: ticketsHistory.totalTimeSeconds,
      metadata: ticketsHistory.metadata,
      serviceName: services.name,
      priorityName: priorities.name,
      priorityColor: priorities.colorHex,
      locationName: locations.name,
      locationNumber: locations.number,
      attendantName: users.name,
    })
    .from(ticketsHistory)
    .innerJoin(services, eq(ticketsHistory.serviceId, services.id))
    .innerJoin(priorities, eq(ticketsHistory.priorityId, priorities.id))
    .leftJoin(locations, eq(ticketsHistory.locationId, locations.id))
    .leftJoin(users, eq(ticketsHistory.userId, users.id))
    .where(
      and(
        eq(ticketsHistory.unitId, params.unitId),
        sql`to_char(coalesce(${ticketsHistory.finishedAt}, ${ticketsHistory.createdAt}) AT TIME ZONE ${timeZone}, 'YYYY-MM-DD') = ${targetDate}`
      )
    )
    .orderBy(desc(ticketsHistory.finishedAt))

  if (params.searchQuery && params.searchQuery.trim()) {
    const normalize = (value?: string | null) =>
      (value || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')

    const q = normalize(params.searchQuery.trim())
    return items.filter((item) => {
      const meta = (item.metadata as Record<string, unknown> | null) || {}
      const observation = typeof meta.observation === 'string' ? meta.observation : null
      const redirectReason = typeof meta.redirectReason === 'string' ? meta.redirectReason : null
      const cancelReason = typeof meta.cancelReason === 'string' ? meta.cancelReason : null

      return (
        normalize(item.formattedTicket).includes(q) ||
        normalize(item.customerName).includes(q) ||
        normalize(item.attendantName).includes(q) ||
        normalize(item.serviceName).includes(q) ||
        normalize(observation).includes(q) ||
        normalize(redirectReason).includes(q) ||
        normalize(cancelReason).includes(q)
      )
    })
  }

  return items
}
