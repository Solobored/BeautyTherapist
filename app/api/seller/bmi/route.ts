import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { getSellerSessionFromRequest } from '@/lib/seller-session-server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
const unauthorized = () => NextResponse.json({ error: 'Sesión de vendedor no válida.' }, { status: 401 })

export async function GET(request: NextRequest) {
  const session = await getSellerSessionFromRequest(request)
  if (!session) return unauthorized()
  const since = new Date(Date.now() - 90 * 86_400_000).toISOString()
  const [stats, decisions, history, services, appointments] = await Promise.all([
    supabaseServer.rpc('bmi_product_stats', { p_brand: session.brandId }),
    supabaseServer.from('bmi_decisions').select('rec_key, status, baseline_units, decided_at').eq('brand_id', session.brandId),
    supabaseServer.from('bmi_decision_history').select('id, rec_key, status, baseline_units, decided_at')
      .eq('brand_id', session.brandId).order('decided_at', { ascending: false }).limit(100),
    supabaseServer.from('services').select('id, name, price, is_active').eq('brand_id', session.brandId),
    supabaseServer.from('appointments').select('service_id, price, starts_at, status')
      .eq('brand_id', session.brandId).in('status', ['confirmed', 'done']).gte('starts_at', since)
      .order('starts_at', { ascending: false }).limit(1000),
  ])
  const error = stats.error || decisions.error || history.error || services.error || appointments.error
  if (error) {
    console.error('seller BMI load failed', error)
    return NextResponse.json({ error: 'No se pudo cargar el análisis de la tienda.' }, { status: 500 })
  }
  const web = Object.fromEntries(((stats.data ?? []) as Array<{ product_id: string; views: number; carts: number; checkouts: number; purchases: number }>).map((r) => [r.product_id, {
    views: Number(r.views), carts: Number(r.carts), checkouts: Number(r.checkouts), purchases: Number(r.purchases),
  }]))
  return NextResponse.json({
    web,
    decisions: decisions.data ?? [],
    history: history.data ?? [],
    services: services.data ?? [],
    appointments: appointments.data ?? [],
  })
}

export async function POST(request: NextRequest) {
  const session = await getSellerSessionFromRequest(request)
  if (!session) return unauthorized()
  const body = await request.json().catch(() => null)
  const { key, status, baseline } = body && typeof body === 'object' ? body as Record<string, unknown> : {}
  const baselineUnits = Number(baseline ?? 0)
  if (
    typeof key !== 'string' || !key.trim() || key.length > 120 ||
    !['accepted', 'rejected', 'postponed'].includes(String(status)) ||
    !Number.isFinite(baselineUnits) || baselineUnits < 0 || baselineUnits > 2_000_000_000
  ) {
    return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 })
  }
  const { error } = await supabaseServer.rpc('bmi_save_decision', {
    p_brand: session.brandId,
    p_key: key.trim(),
    p_status: status,
    p_baseline: Math.round(baselineUnits),
  })
  if (error) {
    console.error('seller BMI decision save failed', error)
    return NextResponse.json({ error: 'No se pudo guardar la decisión.' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
