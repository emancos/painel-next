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
 * Rota dinâmica para servir logos e brasões armazenados na pasta public/logos.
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

    const logosDir = path.resolve(process.cwd(), 'public', 'logos')
    const requestedPath = path.resolve(logosDir, ...pathSegments)

    // Proteção rigorosa contra Directory Traversal e bypass de prefixo de diretório irmão
    if (!requestedPath.startsWith(logosDir + path.sep)) {
      return new NextResponse('Acesso proibido', { status: 403 })
    }

    let fileStats
    try {
      fileStats = await stat(requestedPath)
    } catch {
      return new NextResponse('Logo não encontrado', { status: 404 })
    }

    if (!fileStats.isFile()) {
      return new NextResponse('Logo não encontrado', { status: 404 })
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
    console.error('[Logo Stream Error]:', error)
    return new NextResponse('Erro interno ao ler logo', { status: 500 })
  }
}
