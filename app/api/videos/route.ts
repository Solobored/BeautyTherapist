import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { fetchPublicVideos } from '@/lib/videos'
import { checkDistributedRateLimit, clientIp } from '@/lib/rate-limit-ip'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const rateLimit = await checkDistributedRateLimit(`videos-read:${clientIp(request)}`, 60, 60_000)
    if (!rateLimit.ok) {
      return NextResponse.json(
        { error: 'Demasiadas consultas. Inténtalo más tarde.' },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } },
      )
    }

    const { searchParams } = new URL(request.url)
    const resultLimit = Math.min(Math.max(Number(searchParams.get('limit') ?? '10'), 1), 20)
    const videos = await fetchPublicVideos({ limit: resultLimit })

    return NextResponse.json({
      videos,
      nextCursor: null,
    })
  } catch (error) {
    console.error('api/videos GET', error)
    return NextResponse.json({ error: 'No se pudieron cargar los videos.' }, { status: 503 })
  }
}
