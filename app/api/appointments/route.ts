import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { UUID } from '@/lib/services'
import { checkDistributedRateLimit, clientIp } from '@/lib/rate-limit-ip'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const tokenOf = (request: NextRequest) => {
  const token = request.headers.get('x-booking-token') ?? ''
  return UUID.test(token) ? token : null
}

/** Citas que están en el carrito de esta persona (vigentes y sin pagar). */
export async function GET(request: NextRequest) {
  const token = tokenOf(request)
  if (!token) return NextResponse.json({ bookings: [] })
  const { data, error } = await supabaseServer
    .from('appointments')
    .select('id, service_id, brand_id, price, starts_at, hold_expires_at, services(name, image_url, duration_min), brands(brand_name)')
    .eq('holder_token', token)
    .eq('status', 'held')
    .gt('hold_expires_at', new Date().toISOString())
    .order('starts_at')
  if (error) return NextResponse.json({ error: 'No se pudo cargar tu reserva.' }, { status: 500 })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bookings = (data ?? []).map((a: any) => ({
    id: a.id, serviceId: a.service_id, brandId: a.brand_id, price: a.price,
    startsAt: a.starts_at, holdExpiresAt: a.hold_expires_at,
    name: a.services?.name ?? 'Servicio', imageUrl: a.services?.image_url || '/placeholder.svg',
    durationMin: a.services?.duration_min ?? 0, brand: a.brands?.brand_name ?? '',
  }))
  return NextResponse.json({ bookings }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: NextRequest) {
  const rl = await checkDistributedRateLimit(`booking:${clientIp(request)}`, 20, 10 * 60_000)
  if (!rl.ok) return NextResponse.json({ error: 'Demasiados intentos. Espera un momento.' }, { status: 429 })

  const token = tokenOf(request)
  const body = await request.json().catch(() => null)
  const start = new Date(body?.startsAt ?? '')
  if (!token || !UUID.test(body?.serviceId ?? '') || Number.isNaN(start.getTime())) {
    return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
  }

  const { error } = await supabaseServer.rpc('hold_appointment', {
    p_service: body.serviceId, p_start: start.toISOString(), p_token: token,
  })
  if (error) {
    if (error.message.includes('SLOT_TAKEN')) {
      return NextResponse.json({ error: 'Alguien más ya tomó este horario, selecciona otro.' }, { status: 409 })
    }
    if (error.message.includes('TOO_MANY_HOLDS')) {
      return NextResponse.json({ error: 'Ya tienes 3 horas en el carrito. Paga o elimina una.' }, { status: 409 })
    }
    console.error('hold_appointment', error)
    return NextResponse.json({ error: 'No se pudo reservar la hora.' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}

export async function DELETE(request: NextRequest) {
  const token = tokenOf(request)
  const id = request.nextUrl.searchParams.get('id') ?? ''
  if (!token || !UUID.test(id)) return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
  const { error } = await supabaseServer
    .from('appointments')
    .update({ status: 'expired' }) // si ya había un pago en curso, se confirma solo si sigue libre
    .eq('id', id).eq('holder_token', token).eq('status', 'held')
  if (error) return NextResponse.json({ error: 'No se pudo quitar la cita.' }, { status: 500 })
  return NextResponse.json({ ok: true })
}
