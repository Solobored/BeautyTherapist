import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { saveSkinAnalysis } from '@/lib/skin-analysis-store'
import { isSkinSessionToken } from '@/lib/skin-analysis'
import { checkDistributedRateLimit, clientIp } from '@/lib/rate-limit-ip'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

const MAX_REPORT_BYTES = 10 * 1024 * 1024
const ALLOWED_REPORT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])

function detectFileType(buffer: Buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg'
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp'
  }
  if (buffer.toString('ascii', 0, 5) === '%PDF-') return 'application/pdf'
  return null
}

export async function POST(request: NextRequest) {
  const contentLength = Number(request.headers.get('content-length') ?? 0)
  if (contentLength > MAX_REPORT_BYTES + 65_536) {
    return NextResponse.json({ error: 'El archivo supera el tamaño permitido.' }, { status: 413 })
  }

  try {
    const limit = await checkDistributedRateLimit(`skin-analysis-report:${clientIp(request)}`, 6, 60 * 60_000)
    if (!limit.ok) {
      return NextResponse.json(
        { error: 'Demasiados archivos. Inténtalo de nuevo más tarde.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
      )
    }
  } catch (error) {
    console.error('skin-analysis upload rate limit unavailable', error)
    return NextResponse.json({ error: 'El servicio de archivos no está disponible.' }, { status: 503 })
  }

  try {
    const formData = await request.formData()
    const file = formData.get('file')
    const sessionToken = formData.get('sessionToken')
    if (!(file instanceof File) || !isSkinSessionToken(sessionToken)) {
      return NextResponse.json({ error: 'Archivo o sesión inválidos.' }, { status: 400 })
    }
    if (formData.get('privacyConsent') !== 'true') {
      return NextResponse.json({ error: 'Debes aceptar el aviso de privacidad.' }, { status: 400 })
    }
    if (!ALLOWED_REPORT_TYPES.has(file.type)) {
      return NextResponse.json({ error: 'Solo se permiten imágenes JPG, PNG, WebP o documentos PDF.' }, { status: 400 })
    }
    if (file.size <= 0 || file.size > MAX_REPORT_BYTES) {
      return NextResponse.json({ error: 'El archivo debe pesar hasta 10 MB.' }, { status: 400 })
    }

    const buffer = Buffer.from(await file.arrayBuffer())
    if (detectFileType(buffer) !== file.type) {
      return NextResponse.json({ error: 'El contenido del archivo no coincide con su formato declarado.' }, { status: 400 })
    }

    const { data: previousAnalysis, error: previousError } = await supabaseServer
      .from('skin_analyses')
      .select('report_file_public_id')
      .eq('session_token', sessionToken)
      .maybeSingle()

    if (previousError) {
      console.error('skin-analysis previous report lookup failed', previousError)
      return NextResponse.json({ error: 'No se pudo preparar el archivo.' }, { status: 503 })
    }

    const extension = file.type === 'application/pdf'
      ? 'pdf'
      : file.type === 'image/jpeg'
        ? 'jpg'
        : file.type === 'image/png'
          ? 'png'
          : 'webp'
    const storagePath = `${crypto.randomUUID()}.${extension}`
    const { error: uploadError } = await supabaseServer.storage
      .from('skin-analysis-reports')
      .upload(storagePath, buffer, { contentType: file.type, upsert: false })

    if (uploadError) {
      console.error('skin-analysis private report upload failed', uploadError)
      return NextResponse.json({ error: 'No se pudo guardar el archivo privado.' }, { status: 503 })
    }

    const reportFileType = file.type === 'application/pdf' ? 'pdf' : 'image'
    const { id, error } = await saveSkinAnalysis({
      sessionToken,
      source: 'professional_report',
      reportFileUrl: null,
      reportFileType,
      reportFilePublicId: storagePath,
    })

    if (error || !id) {
      const { error: cleanupError } = await supabaseServer.storage.from('skin-analysis-reports').remove([storagePath])
      if (cleanupError) console.error('skin-analysis orphan report cleanup failed', cleanupError)
      console.error('skin-analysis report save failed', error)
      return NextResponse.json({ error: 'El archivo se guardó, pero no se pudo asociar al análisis.' }, { status: 500 })
    }

    const previousPath = previousAnalysis?.report_file_public_id
    if (typeof previousPath === 'string' && previousPath && previousPath !== storagePath) {
      const { error: cleanupError } = await supabaseServer.storage.from('skin-analysis-reports').remove([previousPath])
      if (cleanupError) console.error('skin-analysis previous report cleanup failed', cleanupError)
    }

    const { data: signedFile, error: signedUrlError } = await supabaseServer.storage
      .from('skin-analysis-reports')
      .createSignedUrl(storagePath, 60)

    if (signedUrlError || !signedFile?.signedUrl) {
      console.error('skin-analysis signed URL creation failed', signedUrlError)
      return NextResponse.json({ error: 'No se pudo generar acceso temporal al informe.' }, { status: 503 })
    }

    return NextResponse.json({ analysisId: id, reportFileUrl: signedFile.signedUrl }, { status: 201 })
  } catch (error) {
    console.error('skin-analysis upload-report failed', error)
    return NextResponse.json({ error: 'No se pudo subir el informe.' }, { status: 500 })
  }
}
