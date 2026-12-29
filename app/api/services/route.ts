import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { SERVICE_SELECT, UUID, toService } from '@/lib/services'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const noStore = { headers: { 'Cache-Control': 'no-store' } }

export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams
  const id = q.get('id')
  const date = q.get('date')
  const productId = q.get('pickupFor')

  // Datos de retiro en tienda para la marca de un producto
  if (productId) {
    if (!UUID.test(productId)) return NextResponse.json({ pickup: null }, noStore)
    const { data: product } = await supabaseServer.from('products').select('brand_id').eq('id', productId).maybeSingle()
    const { data } = product
      ? await supabaseServer.from('brand_booking_settings').select('address, allow_pickup').eq('brand_id', product.brand_id).maybeSingle()
      : { data: null }
    return NextResponse.json({ pickup: data?.allow_pickup ? { address: data.address } : null }, noStore)
  }

  // Horas de un servicio en un día
  if (id && date) {
    const token = request.headers.get('x-booking-token')
    if (!UUID.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
    }
    const { data, error } = await supabaseServer.rpc('service_slots', {
      p_service: id, p_day: date, p_token: token && UUID.test(token) ? token : null,
    })
    if (error) return NextResponse.json({ error: 'No se pudieron cargar las horas.' }, { status: 500 })
    const slots = (data ?? []).map((s: { starts_at: string; state: string }) => ({ startsAt: s.starts_at, state: s.state }))
    return NextResponse.json({ slots }, noStore)
  }

  let query = supabaseServer.from('services').select(SERVICE_SELECT).eq('is_active', true).order('created_at', { ascending: false })
  if (id) {
    if (!UUID.test(id)) return NextResponse.json({ services: [] }, noStore)
    query = query.eq('id', id)
  }
  const { data, error } = await query
  if (error) return NextResponse.json({ error: 'No se pudieron cargar los servicios.' }, { status: 500 })
  return NextResponse.json({ services: (data ?? []).map(toService) }, noStore)
}
