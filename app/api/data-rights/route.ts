import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { checkDistributedRateLimit, clientIp } from '@/lib/rate-limit-ip'

const RIGHT_TYPES = ['acceso', 'rectificacion', 'cancelacion', 'oposicion', 'portabilidad', 'bloqueo'] as const
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function POST(request: NextRequest) {
  const contentLength = Number(request.headers.get('content-length') ?? 0)
  if (contentLength > 8192) {
    return NextResponse.json({ error: 'Solicitud demasiado grande.' }, { status: 413 })
  }

  try {
    const limit = await checkDistributedRateLimit(`data-rights:${clientIp(request)}`, 5, 60 * 60_000)
    if (!limit.ok) {
      return NextResponse.json(
        { error: 'Demasiadas solicitudes. Inténtalo más tarde.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
      )
    }

    let body: Record<string, unknown>
    try {
      const parsedBody: unknown = await request.json()
      if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
        return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
      }
      body = parsedBody as Record<string, unknown>
    } catch {
      return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
    }

    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : ''
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    const details = typeof body.details === 'string' ? body.details.trim() : ''
    if (
      !fullName ||
      fullName.length > 120 ||
      !EMAIL_PATTERN.test(email) ||
      email.length > 254 ||
      typeof body.rightType !== 'string' ||
      !RIGHT_TYPES.includes(body.rightType as (typeof RIGHT_TYPES)[number]) ||
      details.length > 4000
    ) {
      return NextResponse.json({ error: 'Datos incompletos o inválidos.' }, { status: 400 })
    }

    const { error } = await supabaseServer.from('data_rights_requests').insert({
      full_name: fullName,
      email,
      right_type: body.rightType,
      details: details || null,
    })

    if (error) {
      console.error('data-rights request insert failed', error)
      return NextResponse.json({ error: 'No pudimos procesar tu solicitud.' }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('data-rights request failed', error)
    return NextResponse.json({ error: 'El servicio no está disponible temporalmente.' }, { status: 503 })
  }
}
