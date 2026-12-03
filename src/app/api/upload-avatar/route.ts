import { NextRequest, NextResponse } from 'next/server'
import { writeFile, mkdir, unlink } from 'fs/promises'
import path from 'path'
import crypto from 'crypto'
import { getCurrentUser, updateUserSession } from '@/lib/auth'
import { db } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { detectSafeImageFormat } from '@/lib/imageValidation'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    // 1. Valida autenticação
    const sessionUser = await getCurrentUser()
    if (!sessionUser) {
      return NextResponse.json(
        { error: 'Não autorizado. Faça login para alterar a foto de perfil.' },
        { status: 401 }
      )
    }

    const formData = await req.formData()
    const file = formData.get('file') as File | null

    if (!file) {
      return NextResponse.json({ error: 'Nenhum arquivo enviado.' }, { status: 400 })
    }

    // 2. Limite de tamanho: máximo 5MB
    if (file.size > 5 * 1024 * 1024) {
      return NextResponse.json(
        { error: 'O tamanho da imagem não deve ultrapassar 5MB.' },
        { status: 400 }
      )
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

    // 4. Diretório public/avatars
    const avatarsDir = path.resolve(process.cwd(), 'public', 'avatars')
    await mkdir(avatarsDir, { recursive: true })

    // 5. Remove avatar anterior de forma segura (com path.basename e verificação de containment)
    const [existingDbUser] = await db
      .select({ avatarUrl: users.avatarUrl })
      .from(users)
      .where(eq(users.id, sessionUser.id))
      .limit(1)

    if (existingDbUser?.avatarUrl && existingDbUser.avatarUrl.startsWith('/avatars/')) {
      const oldFileName = path.basename(existingDbUser.avatarUrl)
      const oldFilePath = path.resolve(avatarsDir, oldFileName)
      if (oldFilePath.startsWith(avatarsDir + path.sep)) {
        try {
          await unlink(oldFilePath)
        } catch {
          // Ignora caso arquivo anterior não exista
        }
      }
    }

    // 6. Nome único do arquivo usando extensão derivada dos magic bytes
    const randomSuffix = crypto.randomBytes(6).toString('hex')
    const fileName = `avatar_${sessionUser.id}_${Date.now()}_${randomSuffix}${detected.extension}`
    const filePath = path.resolve(avatarsDir, fileName)

    if (!filePath.startsWith(avatarsDir + path.sep)) {
      return NextResponse.json({ error: 'Caminho de destino inválido.' }, { status: 400 })
    }

    await writeFile(filePath, buffer)

    const publicUrl = `/avatars/${fileName}`

    // 7. Atualiza no banco de dados
    await db
      .update(users)
      .set({ avatarUrl: publicUrl })
      .where(eq(users.id, sessionUser.id))

    // 8. Atualiza o cookie de sessão para refletir imediatamente na navbar
    await updateUserSession({ avatarUrl: publicUrl })

    return NextResponse.json({
      success: true,
      url: publicUrl,
      fileName,
    })
  } catch (error) {
    console.error('[Upload Avatar Error]:', error)
    return NextResponse.json(
      { error: 'Falha ao processar o upload do avatar.' },
      { status: 500 }
    )
  }
}
