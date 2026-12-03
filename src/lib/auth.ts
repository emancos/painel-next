import { cookies, headers } from 'next/headers'
import { SignJWT, jwtVerify } from 'jose'
import bcrypt from 'bcryptjs'
import crypto from 'crypto'
import { db } from './db'
import { users, locations } from './db/schema'
import { eq } from 'drizzle-orm'
import { getJwtSecret, SESSION_COOKIE_NAME } from './jwt-secret'
import { checkRateLimit, resetRateLimit } from './rateLimit'

// Hash dummy válido de bcrypt para comparação em tempo constante quando o usuário não existe
const DUMMY_BCRYPT_HASH = '$2b$10$CwTycUXWue0Thq9StjUM0uJ8d7E2uV0mT9pK6f2pX3vQ8lK7jX9eW'

export type AllowedRole = 'ADMIN' | 'MANAGER' | 'ATTENDANT' | 'TRIAGE'

export interface SessionUser {
  id: string
  name: string
  email: string
  role: string
  avatarUrl?: string | null
}

/**
 * Gera uma assinatura curta e irreversível do passwordHash para revogar tokens
 * automaticamente sempre que a senha do usuário for alterada.
 */
function computePasswordSignature(passwordHash: string): string {
  return crypto
    .createHmac('sha256', getJwtSecret())
    .update(passwordHash)
    .digest('hex')
    .slice(0, 16)
}

/**
 * Cria token JWT e grava no cookie HTTP-only da sessão.
 */
export async function createSession(user: SessionUser, passwordHash?: string) {
  let pwdSig: string | undefined
  if (passwordHash) {
    pwdSig = computePasswordSignature(passwordHash)
  } else {
    const [dbUser] = await db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, user.id))
      .limit(1)
    if (dbUser?.passwordHash) {
      pwdSig = computePasswordSignature(dbUser.passwordHash)
    }
  }

  const token = await new SignJWT({
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    avatarUrl: user.avatarUrl || null,
    pwdSig,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1d')
    .sign(getJwtSecret())

  const cookieStore = await cookies()
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 60 * 60 * 24, // 24 horas
    path: '/',
  })

  return token
}

/**
 * Atualiza os dados da sessão mantendo o cookie sincronizado.
 */
export async function updateUserSession(updatedData: Partial<SessionUser>, newPasswordHash?: string) {
  const currentUser = await getCurrentUser()
  if (!currentUser) return null

  const newSessionUser: SessionUser = {
    ...currentUser,
    ...updatedData,
  }
  await createSession(newSessionUser, newPasswordHash)
  return newSessionUser
}

/**
 * Obtém o usuário atualmente autenticado validando assinatura JWT e status real no banco
 * (garante revogação imediata se a conta for desativada, excluída, rebaixada ou trocar de senha).
 */
export async function getCurrentUser(): Promise<SessionUser | null> {
  const cookieStore = await cookies()
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value

  if (!token) return null

  try {
    const { payload } = await jwtVerify(token, getJwtSecret())
    const userId = payload.id as string | undefined
    if (!userId) return null

    const [dbUser] = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        avatarUrl: users.avatarUrl,
        active: users.active,
        passwordHash: users.passwordHash,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)

    if (!dbUser || !dbUser.active) {
      return null
    }

    // Revoga automaticamente sessões anteriores à troca de senha
    const tokenPwdSig = payload.pwdSig as string | undefined
    const currentPwdSig = computePasswordSignature(dbUser.passwordHash)
    if (!tokenPwdSig || tokenPwdSig !== currentPwdSig) {
      return null
    }

    return {
      id: dbUser.id,
      name: dbUser.name,
      email: dbUser.email,
      role: dbUser.role,
      avatarUrl: dbUser.avatarUrl || null,
    }
  } catch {
    return null
  }
}

/**
 * Garante autenticação e (opcionalmente) autorização por perfil em Server Actions e APIs.
 */
export async function requireAuth(allowedRoles?: AllowedRole[]): Promise<SessionUser> {
  const user = await getCurrentUser()
  if (!user) {
    throw new Error('Não autorizado. Faça login para continuar.')
  }
  if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(user.role as AllowedRole)) {
    throw new Error('Acesso negado. Permissão insuficiente para esta operação.')
  }
  return user
}

/**
 * Emite um token assinado de escopo restrito para o Painel de TV (modo kiosk sem login).
 * Permite apenas chamadas de TTS e atualização de status de reprodução daquela unidade.
 */
export async function createPanelToken(unitId: string): Promise<string> {
  return new SignJWT({
    scope: 'panel',
    unitId,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('24h')
    .sign(getJwtSecret())
}

/**
 * Verifica um token assinado do Painel de TV.
 */
export async function verifyPanelToken(
  token: string | null | undefined,
  expectedUnitId?: string
): Promise<{ valid: true; unitId: string } | { valid: false }> {
  if (!token) return { valid: false }
  try {
    const { payload } = await jwtVerify(token, getJwtSecret())
    if (payload.scope !== 'panel' || typeof payload.unitId !== 'string') {
      return { valid: false }
    }
    if (expectedUnitId && payload.unitId !== expectedUnitId) {
      return { valid: false }
    }
    return { valid: true, unitId: payload.unitId }
  } catch {
    return { valid: false }
  }
}

async function getClientIp(): Promise<string> {
  try {
    const h = await headers()
    const forwarded = h.get('x-forwarded-for')
    if (forwarded) return forwarded.split(',')[0].trim()
    return h.get('x-real-ip') || 'unknown'
  } catch {
    return 'unknown'
  }
}

/**
 * Realiza login com e-mail e senha com proteção contra força bruta e enumeração de contas.
 */
export async function authenticateUser(email: string, password: string): Promise<
  { success: true; user: SessionUser } | { success: false; message: string }
> {
  const normalizedEmail = email.trim().toLowerCase()
  const clientIp = await getClientIp()

  // Rate limit por IP e por e-mail (máx. 8 tentativas por IP e 5 por e-mail em 15 minutos)
  const [ipLimit, emailLimit] = await Promise.all([
    checkRateLimit({ key: `login:ip:${clientIp}`, maxAttempts: 15, windowSeconds: 900 }),
    checkRateLimit({ key: `login:email:${normalizedEmail}`, maxAttempts: 5, windowSeconds: 900 }),
  ])

  if (!ipLimit.allowed || !emailLimit.allowed) {
    const retryMin = Math.max(1, Math.ceil(Math.max(ipLimit.retryAfterSeconds, emailLimit.retryAfterSeconds) / 60))
    return {
      success: false,
      message: `Muitas tentativas de acesso. Tente novamente em ${retryMin} minuto(s).`,
    }
  }

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, normalizedEmail))
    .limit(1)

  if (!user || !user.active) {
    // Executa comparação dummy para evitar timing attack / enumeração de contas
    await bcrypt.compare(password, DUMMY_BCRYPT_HASH)
    return { success: false, message: 'E-mail ou senha inválidos.' }
  }

  const isValidPassword = await bcrypt.compare(password, user.passwordHash)
  if (!isValidPassword) {
    return { success: false, message: 'E-mail ou senha inválidos.' }
  }

  // Limpa contador de falhas do e-mail após login válido
  await resetRateLimit(`login:email:${normalizedEmail}`)

  const sessionUser: SessionUser = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    avatarUrl: user.avatarUrl || null,
  }

  await createSession(sessionUser, user.passwordHash)

  return { success: true, user: sessionUser }
}

/**
 * Finaliza a sessão do usuário.
 */
export async function logoutUser() {
  const cookieStore = await cookies()
  cookieStore.delete(SESSION_COOKIE_NAME)
  return { success: true }
}

/**
 * Vincula o usuário/atendente a uma mesa ou guichê.
 */
export async function bindUserToLocation(userId: string, locationId: string) {
  await db
    .update(locations)
    .set({ currentUserId: null })
    .where(eq(locations.currentUserId, userId))

  const [updated] = await db
    .update(locations)
    .set({ currentUserId: userId })
    .where(eq(locations.id, locationId))
    .returning()

  return updated
}
