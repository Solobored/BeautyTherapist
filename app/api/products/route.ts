import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { getSellerSessionFromRequest } from '@/lib/seller-session-server'
import { checkDistributedRateLimit, clientIp } from '@/lib/rate-limit-ip'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const limit = await checkDistributedRateLimit(`products-read:${clientIp(request)}`, 120, 60_000)
    if (!limit.ok) {
      return NextResponse.json(
        { error: 'Demasiadas consultas. Inténtalo más tarde.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
      )
    }

    const { searchParams } = new URL(request.url)
    const brandId = searchParams.get('brandId')?.trim()
    const search = searchParams.get('search')?.trim()
    const sellerOnly = searchParams.get('sellerOnly') === 'true'
    const session = sellerOnly ? await getSellerSessionFromRequest(request) : null

    if (sellerOnly && !session) {
      return NextResponse.json({ error: 'Sesión de vendedor no válida.' }, { status: 401 })
    }

    let query = supabaseServer
      .from('products')
      .select(
        `
        id,
        brand_id,
        name_es,
        name_en,
        price,
        status,
        product_images (url, position)
      `
      )
      .order('created_at', { ascending: false })
      .limit(20)

    if (sellerOnly && session) {
      query = query.eq('brand_id', session.brandId)
    } else if (brandId) {
      query = query.eq('brand_id', brandId)
    }

    if (!sellerOnly) {
      query = query.eq('status', 'active')
    }

    if (search) {
      const safeSearch = search.replace(/[^\p{L}\p{N}\s'-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
      if (safeSearch) {
        query = query.or(`name_es.ilike.%${safeSearch}%,name_en.ilike.%${safeSearch}%`)
      }
    }

    const { data, error } = await query
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    const products = (data ?? []).map((row) => ({
      id: row.id,
      brandId: row.brand_id,
      name: row.name_es || row.name_en,
      imageUrl:
        row.product_images?.slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0]?.url ??
        '/placeholder.svg',
      price: Number(row.price ?? 0),
      slug: row.id,
      status: row.status,
    }))

    return NextResponse.json({ products })
  } catch (error) {
    console.error('api/products', error)
    return NextResponse.json({ error: 'Error al buscar productos' }, { status: 500 })
  }
}
