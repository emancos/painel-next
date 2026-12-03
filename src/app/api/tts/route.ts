import { NextRequest, NextResponse } from 'next/server'
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts'
import { getCurrentUser, verifyPanelToken } from '@/lib/auth'
import { checkRateLimit } from '@/lib/rateLimit'

export const dynamic = 'force-dynamic'

// Cache em memória com limite de itens e limite máximo de bytes (evita OOM)
const ttsAudioCache = new Map<string, Buffer>()
let ttsCacheBytes = 0
const MAX_CACHE_ITEMS = 150
const MAX_CACHE_BYTES = 20 * 1024 * 1024 // 20 MB
const MAX_TEXT_LENGTH = 300

const RATE_REGEX = /^[+-]?\d{1,2}%$/
const PITCH_REGEX = /^[+-]?\d{1,2}Hz$/

// Mapeamento e validação de vozes válidas do Microsoft Edge-TTS
const VALID_VOICES = new Set([
  'pt-BR-FranciscaNeural',
  'pt-BR-AntonioNeural',
  'pt-BR-ThalitaMultilingualNeural',
  'pt-PT-RaquelNeural',
  'pt-PT-DuarteNeural',
])

function normalizeVoice(rawVoice?: string): string {
  if (!rawVoice) return 'pt-BR-FranciscaNeural'

  if (rawVoice === 'pt-BR-ThalitaNeural') return 'pt-BR-ThalitaMultilingualNeural'
  if (VALID_VOICES.has(rawVoice)) return rawVoice

  const lower = rawVoice.toLowerCase()
  if (lower.includes('antonio') || lower.includes('donato') || lower.includes('fabio') || lower.includes('humberto') || lower.includes('julio') || lower.includes('nicolau') || lower.includes('valerio') || lower.includes('duarte')) {
    return 'pt-BR-AntonioNeural'
  }
  if (lower.includes('thalita')) {
    return 'pt-BR-ThalitaMultilingualNeural'
  }
  if (lower.includes('raquel')) {
    return 'pt-PT-RaquelNeural'
  }
  return 'pt-BR-FranciscaNeural'
}

function sanitizeRate(rawRate?: unknown): string {
  if (typeof rawRate === 'string' && RATE_REGEX.test(rawRate.trim())) {
    return rawRate.trim()
  }
  return '+0%'
}

function sanitizePitch(rawPitch?: unknown): string {
  if (typeof rawPitch === 'string' && PITCH_REGEX.test(rawPitch.trim())) {
    return rawPitch.trim()
  }
  return '+0Hz'
}

function storeInCache(key: string, buffer: Buffer) {
  if (buffer.length > 2 * 1024 * 1024) return // Nunca cacheia áudios > 2MB

  while (
    (ttsAudioCache.size >= MAX_CACHE_ITEMS || ttsCacheBytes + buffer.length > MAX_CACHE_BYTES) &&
    ttsAudioCache.size > 0
  ) {
    const oldestKey = ttsAudioCache.keys().next().value
    if (!oldestKey) break
    const oldestBuf = ttsAudioCache.get(oldestKey)
    if (oldestBuf) ttsCacheBytes -= oldestBuf.length
    ttsAudioCache.delete(oldestKey)
  }

  ttsAudioCache.set(key, buffer)
  ttsCacheBytes += buffer.length
}

async function synthesizeToBuffer(text: string, voice: string, rate: string, pitch: string, retries = 2): Promise<Buffer> {
  const cacheKey = `${voice}_${rate}_${pitch}_${text}`
  if (ttsAudioCache.has(cacheKey)) {
    return ttsAudioCache.get(cacheKey)!
  }

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const tts = new MsEdgeTTS()
      await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3)

      const streamResult = tts.toStream(text, {
        rate,
        pitch,
      })

      const chunks: Buffer[] = []
      await new Promise<void>((resolve, reject) => {
        streamResult.audioStream.on('data', (chunk: Buffer) => chunks.push(chunk))
        streamResult.audioStream.once('end', () => resolve())
        streamResult.audioStream.once('error', (err: Error) => reject(err))
      })

      const buffer = Buffer.concat(chunks)
      if (buffer.length === 0) {
        throw new Error('Nenhum dado de áudio foi retornado pelo sintetizador.')
      }

      storeInCache(cacheKey, buffer)
      return buffer
    } catch (err) {
      console.warn(`[API TTS] Tentativa ${attempt}/${retries} falhou (${voice}):`, (err as Error).message)
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 700))
      } else {
        throw err
      }
    }
  }

  throw new Error('Falha na síntese de áudio após tentativas.')
}

export async function POST(req: NextRequest) {
  try {
    // 1. Autorização: aceita token assinado do Painel de TV ou sessão autenticada (ex.: simulador Admin)
    let rateKey = ''
    const panelToken = req.headers.get('x-panel-token')
    const panelAuth = await verifyPanelToken(panelToken)

    if (panelAuth.valid) {
      rateKey = `tts:panel:${panelAuth.unitId}`
    } else {
      const sessionUser = await getCurrentUser()
      if (!sessionUser) {
        return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })
      }
      rateKey = `tts:user:${sessionUser.id}`
    }

    // 2. Rate limiting (60 sínteses/minuto por unidade/usuário)
    const rl = await checkRateLimit({ key: rateKey, maxAttempts: 60, windowSeconds: 60 })
    if (!rl.allowed) {
      return NextResponse.json({ error: 'Limite de sínteses de voz excedido.' }, { status: 429 })
    }

    const body = await req.json().catch(() => ({}))
    const rawText = body?.text
    if (typeof rawText !== 'string' || !rawText.trim()) {
      return NextResponse.json({ error: 'É necessário fornecer "text".' }, { status: 400 })
    }

    // Remove caracteres de controle/XML para evitar SSML injection e aplica limite de tamanho
    const cleanText = rawText
      .replace(/[<>]/g, ' ')
      .replace(/[\x00-\x1F\x7F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()

    if (!cleanText || cleanText.length > MAX_TEXT_LENGTH) {
      return NextResponse.json(
        { error: `O texto para síntese deve ter entre 1 e ${MAX_TEXT_LENGTH} caracteres.` },
        { status: 400 }
      )
    }

    const voice = normalizeVoice(typeof body?.voice === 'string' ? body.voice : undefined)
    const rate = sanitizeRate(body?.rate)
    const pitch = sanitizePitch(body?.pitch)

    const audioBuffer = await synthesizeToBuffer(cleanText, voice, rate, pitch)

    return new Response(new Uint8Array(audioBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'audio/mpeg',
        'Content-Length': audioBuffer.length.toString(),
        'Cache-Control': 'private, no-store, no-cache, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (error) {
    console.error('[API TTS POST] Erro ao sintetizar áudio:', (error as Error).message)
    return NextResponse.json(
      { error: 'Falha na síntese de voz via Edge-TTS.' },
      { status: 500 }
    )
  }
}

export async function GET() {
  // Desabilitado para impedir exposição de dados pessoais (nomes) em URLs, logs de proxy e cache público
  return NextResponse.json(
    { error: 'Método não permitido. Utilize POST /api/tts com credencial válida.' },
    { status: 405, headers: { Allow: 'POST' } }
  )
}
