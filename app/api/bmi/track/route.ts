import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { checkDistributedRateLimit, clientIp } from '@/lib/rate-limit-ip'

export const runtime = 'nodejs'

export async function POST(request: NextRequest) {
  const done = () => new NextResponse(null, { status: 204 })
  const contentLength = Number(request.headers.get('content-length') ?? 0)
  if (contentLength > 1024) return done()
  try {
    const body = await request.json()
    if (!body || typeof body !== 'object') return done()
    const { productId, type, visitor } = body as Record<string, unknown>
    if (typeof productId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(productId)) return done()
    if (!['view', 'add_to_cart', 'checkout'].includes(String(type))) return done()
    if (typeof visitor !== 'string' || !/^[0-9a-f-]{36}$/i.test(visitor)) return done()
    if (!(await checkDistributedRateLimit(`bmi:${clientIp(request)}`, 120, 60_000)).ok) return done()
    const { data } = await supabaseServer.from('products').select('brand_id').eq('id', productId).maybeSingle()
    if (data) await supabaseServer.from('bmi_events').insert({ brand_id: data.brand_id, product_id: productId, type, visitor })
  } catch (e) {
    console.error('bmi track', e)
  }
  return done()
}
