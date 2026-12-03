import { NextRequest, NextResponse } from 'next/server'
import { readFile, stat } from 'fs/promises'
import path from 'path'

export const dynamic = 'force-dynamic'

const MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
}

/**
 * Rota dinâmica para servir fotos e avatares armazenados na pasta public/avatars.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  try {
    const resolvedParams = await params
    const pathSegments = resolvedParams.path || []

    if (pathSegments.length === 0) {
      return new NextResponse('Arquivo não informado', { status: 404 })
    }

    const avatarsDir = path.resolve(process.cwd(), 'public', 'avatars')
    const requestedPath = path.resolve(avatarsDir, ...pathSegments)

    // Proteção rigorosa contra Directory Traversal e bypass de prefixo de diretório irmão
    if (!requestedPath.startsWith(avatarsDir + path.sep)) {
      return new NextResponse('Acesso proibido', { status: 403 })
    }

    let fileStats
    try {
      fileStats = await stat(requestedPath)
    } catch {
      return new NextResponse('Avatar não encontrado', { status: 404 })
    }

    if (!fileStats.isFile()) {
      return new NextResponse('Avatar não encontrado', { status: 404 })
    }

    const ext = path.extname(requestedPath).toLowerCase()
    const contentType = MIME_TYPES[ext]
    if (!contentType) {
      return new NextResponse('Formato de arquivo não permitido', { status: 403 })
    }

    const fileBuffer = await readFile(requestedPath)

    return new NextResponse(fileBuffer, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    })
  } catch (error) {
    console.error('[Avatar Stream Error]:', error)
    return new NextResponse('Erro interno ao ler avatar', { status: 500 })
  }
}
