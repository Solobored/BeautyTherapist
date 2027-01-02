import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { checkDistributedRateLimit, clientIp } from '@/lib/rate-limit-ip'

export async function POST(request: NextRequest) {
  const done = () => new NextResponse(null, { status: 204 })
  if (Number(request.headers.get('content-length') ?? 0) > 2048) return done()
  try {
    const b = await request.json().catch(() => null)
    const sessionId = typeof b?.session === 'string' ? b.session : ''
    const rawPath = typeof b?.path === 'string' ? b.path : ''
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId) ||
      !rawPath.startsWith('/') || rawPath.startsWith('//') || /[\r\n]/.test(rawPath)) return done()
    const rate = await checkDistributedRateLimit(`bmip:${clientIp(request)}`, 120, 60_000)
    if (!rate.ok) return done()
    const text = (v: unknown) => (typeof v === 'string' && v ? v.slice(0, 80).toLowerCase() : null)
    const path = rawPath.slice(0, 200).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi, ':id')
    let brandId: string | null = null
    const productId = rawPath.match(/^\/shop\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/?$/i)?.[1]
    const brandSlug = rawPath.match(/^\/brands\/([a-z0-9-]+)\/?$/i)?.[1]
    if (productId) {
      const { data } = await supabaseServer.from('products').select('brand_id').eq('id', productId).maybeSingle()
      brandId = data?.brand_id ?? null
    } else if (brandSlug) {
      const { data } = await supabaseServer.from('brands').select('id').eq('brand_slug', brandSlug).maybeSingle()
      brandId = data?.id ?? null
    }
    if ((productId || brandSlug) && !brandId) return done()
    await supabaseServer.from('bmi_pageviews').insert({ brand_id: brandId, session: sessionId, path, utm_source: text(b.source), utm_campaign: text(b.campaign) })
  } catch (error) {
    console.error('BMI page view tracking failed', error)
  }
  return new NextResponse(null, { status: 204 })
}
