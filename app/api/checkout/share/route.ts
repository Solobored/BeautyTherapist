import { NextRequest, NextResponse } from 'next/server'
import crypto from 'node:crypto'
import { supabaseServer } from '@/lib/supabase-server'
import { checkDistributedRateLimit, clientIp } from '@/lib/rate-limit-ip'
import { toAbsoluteUrl } from '@/lib/site-url'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export async function POST(request: NextRequest) {
  const contentLength = Number(request.headers.get('content-length') ?? 0)
  if (contentLength > 12_288) {
    return NextResponse.json({ error: 'Solicitud demasiado grande.' }, { status: 413 })
  }

  try {
    const limit = await checkDistributedRateLimit(`checkout-share:${clientIp(request)}`, 10, 15 * 60_000)
    if (!limit.ok) {
      return NextResponse.json(
        { error: 'Demasiadas solicitudes. Inténtalo más tarde.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
      )
    }

    let body: { items?: unknown; couponCode?: unknown }
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
    }

    if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 30) {
      return NextResponse.json({ error: 'El carrito no puede estar vacío.' }, { status: 400 })
    }

    const quantities = new Map<string, number>()
    for (const entry of body.items) {
      if (
        !entry ||
        typeof entry !== 'object' ||
        !('id' in entry) ||
        typeof entry.id !== 'string' ||
        !UUID_PATTERN.test(entry.id) ||
        !('quantity' in entry) ||
        !Number.isInteger(entry.quantity) ||
        Number(entry.quantity) < 1
      ) {
        return NextResponse.json({ error: 'El carrito contiene productos inválidos.' }, { status: 400 })
      }

      const quantity = (quantities.get(entry.id) ?? 0) + Number(entry.quantity)
      if (quantity > 50) {
        return NextResponse.json({ error: 'La cantidad solicitada supera el límite permitido.' }, { status: 400 })
      }
      quantities.set(entry.id, quantity)
    }

    if (body.couponCode != null && (typeof body.couponCode !== 'string' || body.couponCode.length > 80)) {
      return NextResponse.json({ error: 'Cupón inválido.' }, { status: 400 })
    }

    const token = crypto.randomBytes(32).toString('base64url')
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
    const sessionData = {
      items: Array.from(quantities, ([id, quantity]) => ({ id, quantity })),
      couponCode: typeof body.couponCode === 'string' ? body.couponCode.trim() : null,
    }

    const { error } = await supabaseServer
      .from('shared_checkout_sessions')
      .insert({ token, session_data: sessionData, expires_at: expiresAt })

    if (error) {
      console.error('checkout share insert failed', error)
      return NextResponse.json({ error: 'No se pudo guardar la sesión.' }, { status: 500 })
    }

    return NextResponse.json(
      { shareUrl: toAbsoluteUrl(`/checkout?session=${encodeURIComponent(token)}`) },
      { status: 201 },
    )
  } catch (error) {
    console.error('checkout share failed', error)
    return NextResponse.json({ error: 'No se pudo generar el enlace de compra.' }, { status: 503 })
  }
}
