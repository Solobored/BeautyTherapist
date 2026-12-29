import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { getSellerSessionFromRequest } from '@/lib/seller-session-server'
import { SERVICE_SELECT, UUID, toService } from '@/lib/services'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status })
const TIME = /^([01]\d|2[0-3]):[0-5]\d(:\d\d)?$/

export async function GET(request: NextRequest) {
  const session = await getSellerSessionFromRequest(request)
  if (!session) return fail('Sesión de vendedor no válida.', 401)
  const brandId = session.brandId
  const [services, settings, appointments] = await Promise.all([
    supabaseServer.from('services').select(SERVICE_SELECT).eq('brand_id', brandId).order('created_at', { ascending: false }),
    supabaseServer.from('brand_booking_settings').select('*').eq('brand_id', brandId).maybeSingle(),
    supabaseServer.from('appointments')
      .select('id, starts_at, status, price, services(name), orders(buyer_name, buyer_phone, buyer_email)')
      .eq('brand_id', brandId).in('status', ['confirmed', 'done', 'conflict'])
      .gte('starts_at', new Date(Date.now() - 7 * 86_400_000).toISOString())
      .order('starts_at'),
  ])
  if (services.error || settings.error || appointments.error) return fail('No se pudieron cargar los servicios.', 500)
  return NextResponse.json({
    services: (services.data ?? []).map(toService),
    settings: settings.data,
    appointments: appointments.data ?? [],
  })
}

export async function POST(request: NextRequest) {
  const session = await getSellerSessionFromRequest(request)
  if (!session) return fail('Sesión de vendedor no válida.', 401)
  const brandId = session.brandId
  const body = await request.json().catch(() => null)
  if (!body) return fail('Solicitud inválida.')

  if (body.action === 'save-service') {
    const s = body.service ?? {}
    const row = {
      brand_id: brandId,
      name: String(s.name ?? '').trim().slice(0, 120),
      description: String(s.description ?? '').trim().slice(0, 2000),
      benefits: String(s.benefits ?? '').trim().slice(0, 2000),
      preparation: String(s.preparation ?? '').trim().slice(0, 2000),
      arrive_before_min: Math.min(120, Math.max(0, Math.round(Number(s.arriveBeforeMin ?? 10)) || 0)),
      price: Number(s.price),
      duration_min: Number(s.durationMin),
      image_url: /^https:\/\//.test(s.imageUrl ?? '') ? String(s.imageUrl).slice(0, 500) : '',
      is_active: s.isActive !== false,
    }
    if (!row.name || !Number.isInteger(row.price) || row.price <= 0 || !Number.isInteger(row.duration_min) || row.duration_min < 10 || row.duration_min > 480) {
      return fail('Revisa nombre, precio y duración (10 a 480 minutos).')
    }
    const result = UUID.test(s.id ?? '')
      ? await supabaseServer.from('services').update(row).eq('id', s.id).eq('brand_id', brandId)
      : await supabaseServer.from('services').insert(row)
    return result.error ? fail('No se pudo guardar el servicio.', 500) : NextResponse.json({ ok: true })
  }

  if (body.action === 'save-settings') {
    const s = body.settings ?? {}
    const time = (v: unknown) => (typeof v === 'string' && TIME.test(v) ? v : null)
    const row = {
      brand_id: brandId,
      address: String(s.address ?? '').trim().slice(0, 200),
      allow_pickup: Boolean(s.allow_pickup),
      open_days: (Array.isArray(s.open_days) ? s.open_days : []).filter((d: unknown) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6),
      open_time: time(s.open_time),
      close_time: time(s.close_time),
      break_start: time(s.break_start),
      break_end: time(s.break_end),
      blocked_dates: (Array.isArray(s.blocked_dates) ? s.blocked_dates : []).filter((d: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(d))).slice(0, 100),
    }
    if (!row.open_time || !row.close_time || row.open_time >= row.close_time) return fail('El horario de apertura debe ser anterior al de cierre.')
    if (row.allow_pickup && !row.address) return fail('Escribe la dirección para permitir el retiro en tienda.')
    const { error } = await supabaseServer.from('brand_booking_settings').upsert(row, { onConflict: 'brand_id' })
    return error ? fail('No se pudo guardar el horario.', 500) : NextResponse.json({ ok: true })
  }

  if (body.action === 'appointment-status') {
    if (!UUID.test(body.id ?? '') || !['done', 'cancelled'].includes(body.status)) return fail('Solicitud inválida.')
    const { error } = await supabaseServer.from('appointments').update({ status: body.status })
      .eq('id', body.id).eq('brand_id', brandId).in('status', ['confirmed', 'conflict'])
    return error ? fail('No se pudo actualizar la cita.', 500) : NextResponse.json({ ok: true })
  }
  return fail('Acción desconocida.')
}
