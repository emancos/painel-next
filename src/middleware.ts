import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { jwtVerify } from 'jose'
import { getJwtSecret, SESSION_COOKIE_NAME } from '@/lib/jwt-secret'

interface TokenPayload {
  id: string
  name: string
  email: string
  role: string
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value

  let user: TokenPayload | null = null

  if (token) {
    try {
      const { payload } = await jwtVerify(token, getJwtSecret())
      if (payload.id && payload.role) {
        user = {
          id: payload.id as string,
          name: payload.name as string,
          email: payload.email as string,
          role: payload.role as string,
        }
      }
    } catch {
      user = null
    }
  }

  // 1. ROTA /triagem: Apenas usuários autenticados têm acesso
  if (pathname.startsWith('/triagem')) {
    if (!user) {
      const loginUrl = new URL('/login', request.url)
      loginUrl.searchParams.set('redirect', pathname)
      return NextResponse.redirect(loginUrl)
    }
    return NextResponse.next()
  }

  // 2. ROTA /painel/:unitId/config: Requer autenticação (o painel /painel/:unitId continua público em modo kiosk)
  if (/^\/painel\/[^/]+\/config(\/|$)/.test(pathname)) {
    if (!user) {
      const loginUrl = new URL('/login', request.url)
      loginUrl.searchParams.set('redirect', pathname)
      return NextResponse.redirect(loginUrl)
    }
    return NextResponse.next()
  }

  // 3. REGRA DO OPERADOR DE TRIAGEM (TRIAGE):
  // Só pode acessar /triagem, /perfil e /painel/... (Painel de Chamados / TV)
  if (user && user.role === 'TRIAGE') {
    if (
      pathname.startsWith('/atendimento') ||
      pathname.startsWith('/admin') ||
      pathname === '/'
    ) {
      return NextResponse.redirect(new URL('/triagem', request.url))
    }
  }

  // 4. ROTA /atendimento: Requer autenticação e bloqueia perfil TRIAGE
  if (pathname.startsWith('/atendimento')) {
    if (!user) {
      const loginUrl = new URL('/login', request.url)
      loginUrl.searchParams.set('redirect', pathname)
      return NextResponse.redirect(loginUrl)
    }
    if (user.role === 'TRIAGE') {
      return NextResponse.redirect(new URL('/triagem', request.url))
    }
    return NextResponse.next()
  }

  // 5. ROTA /admin: Requer autenticação e perfil exclusivo ADMIN
  if (pathname.startsWith('/admin')) {
    if (!user) {
      const loginUrl = new URL('/login', request.url)
      loginUrl.searchParams.set('redirect', pathname)
      return NextResponse.redirect(loginUrl)
    }
    if (user.role !== 'ADMIN') {
      if (user.role === 'TRIAGE') {
        return NextResponse.redirect(new URL('/triagem', request.url))
      }
      return NextResponse.redirect(new URL('/atendimento', request.url))
    }
    return NextResponse.next()
  }

  // 6. ROTA /perfil: Acessível por qualquer usuário autenticado (ADMIN, ATTENDANT, TRIAGE)
  if (pathname.startsWith('/perfil')) {
    if (!user) {
      const loginUrl = new URL('/login', request.url)
      loginUrl.searchParams.set('redirect', pathname)
      return NextResponse.redirect(loginUrl)
    }
    return NextResponse.next()
  }

  return NextResponse.next()
}

export const config = {
  matcher: [
    '/triagem/:path*',
    '/atendimento/:path*',
    '/admin/:path*',
    '/perfil/:path*',
    '/painel/:unitId/config/:path*',
    '/painel/:unitId/config',
    '/',
  ],
}
