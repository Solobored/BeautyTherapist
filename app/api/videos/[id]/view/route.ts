import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { checkDistributedRateLimit, clientIp } from '@/lib/rate-limit-ip'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params
    const limit = await checkDistributedRateLimit(`video-view:${id}:${clientIp(_request)}`, 20, 60_000)
    if (!limit.ok) {
      return NextResponse.json(
        { error: 'Demasiadas solicitudes. Inténtalo más tarde.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
      )
    }

    const { data, error } = await supabaseServer.rpc('increment_video_views', { p_video_id: id })

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ ok: true, viewsCount: data })
  } catch (error) {
    console.error('api/videos/[id]/view POST', error)
    return NextResponse.json({ error: 'Error al registrar vista' }, { status: 500 })
  }
}
