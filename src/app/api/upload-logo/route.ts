import { NextRequest, NextResponse } from 'next/server'
import { writeFile, mkdir } from 'fs/promises'
import path from 'path'
import crypto from 'crypto'
import { getCurrentUser } from '@/lib/auth'
import { detectSafeImageFormat } from '@/lib/imageValidation'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    // 1. Exige autenticação com perfil ADMIN
    const sessionUser = await getCurrentUser()
    if (!sessionUser) {
      return NextResponse.json(
        { error: 'Não autorizado. Faça login como administrador.' },
        { status: 401 }
      )
    }
    if (sessionUser.role !== 'ADMIN') {
      return NextResponse.json(
        { error: 'Acesso negado. Apenas administradores podem enviar logos.' },
        { status: 403 }
      )
    }

    const formData = await req.formData()
    const file = formData.get('file') as File | null

    if (!file) {
      return NextResponse.json({ error: 'Nenhum arquivo enviado.' }, { status: 400 })
    }

    // 2. Limite de 5MB
    if (file.size > 5 * 1024 * 1024) {
      return NextResponse.json({ error: 'O arquivo não deve ultrapassar 5MB.' }, { status: 400 })
    }

    const bytes = await file.arrayBuffer()
    const buffer = Buffer.from(bytes)

    // 3. Validação estrita por magic bytes (apenas PNG, JPEG e WEBP — bloqueia SVG e arquivos ativos)
    const detected = detectSafeImageFormat(buffer)
    if (!detected) {
      return NextResponse.json(
        { error: 'Formato inválido ou não permitido. Envie uma imagem válida nos formatos PNG, JPEG ou WEBP.' },
        { status: 400 }
      )
    }

    // 4. Diretório public/logos
    const logosDir = path.resolve(process.cwd(), 'public', 'logos')
    await mkdir(logosDir, { recursive: true })

    // 5. Nome aleatório seguro usando extensão derivada exclusivamente dos magic bytes
    const randomId = crypto.randomBytes(8).toString('hex')
    const fileName = `logo_${Date.now()}_${randomId}${detected.extension}`
    const filePath = path.resolve(logosDir, fileName)

    if (!filePath.startsWith(logosDir + path.sep)) {
      return NextResponse.json({ error: 'Caminho de destino inválido.' }, { status: 400 })
    }

    await writeFile(filePath, buffer)

    const publicUrl = `/logos/${fileName}`

    return NextResponse.json({
      success: true,
      url: publicUrl,
      fileName,
    })
  } catch (error) {
    console.error('[Upload Logo Error]:', error)
    return NextResponse.json(
      { error: 'Falha ao processar o upload do arquivo.' },
      { status: 500 }
    )
  }
}
