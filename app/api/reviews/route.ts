import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { checkDistributedRateLimit, clientIp } from '@/lib/rate-limit-ip'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const limit = await checkDistributedRateLimit(`reviews-read:${clientIp(request)}`, 60, 60_000)
    if (!limit.ok) {
      return NextResponse.json(
        { error: 'Demasiadas consultas. Inténtalo más tarde.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
      )
    }

    const { searchParams } = new URL(request.url)
    const productId = searchParams.get('productId')?.trim()

    if (!productId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(productId)) {
      return NextResponse.json({ error: 'productId inválido.' }, { status: 400 })
    }

    const { data, error } = await supabaseServer
      .from('reviews')
      .select(
        `
        id,
        reviewer_name,
        rating,
        title,
        content,
        verified_purchase,
        helpful_count,
        created_at,
        referenced_product_id,
        referenced_product:products!reviews_referenced_product_id_fkey (
          id,
          name_es,
          name_en,
          product_images (url, position)
        )
      `
      )
      .eq('product_id', productId)
      .order('created_at', { ascending: false })
      .limit(100)

    if (error) {
      console.error('reviews query failed', error)
      return NextResponse.json({ error: 'No se pudieron cargar las reseñas.' }, { status: 503 })
    }

    const reviews = (data ?? []).map((row) => {
      const referenced = Array.isArray(row.referenced_product)
        ? row.referenced_product[0]
        : row.referenced_product

      return {
        id: row.id,
        productId,
        reviewerName: row.reviewer_name,
        rating: row.rating,
        title: row.title,
        content: row.content,
        verifiedPurchase: row.verified_purchase ?? false,
        date: row.created_at,
        helpfulCount: row.helpful_count ?? 0,
        referencedProduct: referenced
          ? {
              id: referenced.id,
              name: referenced.name_es || referenced.name_en,
              imageUrl:
                referenced.product_images?.slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0]
                  ?.url ?? '/placeholder.svg',
              slug: referenced.id,
            }
          : undefined,
      }
    })

    const averageRating =
      reviews.length > 0
        ? reviews.reduce((sum, review) => sum + review.rating, 0) / reviews.length
        : 0

    return NextResponse.json({
      reviews,
      averageRating,
      totalReviews: reviews.length,
    })
  } catch (error) {
    console.error('api/reviews GET', error)
    return NextResponse.json({ error: 'Error al cargar reseñas' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const contentLength = Number(request.headers.get('content-length') ?? 0)
    if (contentLength > 8192) {
      return NextResponse.json({ error: 'Solicitud demasiado grande.' }, { status: 413 })
    }

    const limit = await checkDistributedRateLimit(`reviews-write:${clientIp(request)}`, 5, 60 * 60_000)
    if (!limit.ok) {
      return NextResponse.json(
        { error: 'Demasiadas reseñas. Inténtalo más tarde.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
      )
    }

    let body: {
      productId?: unknown
      reviewerName?: unknown
      rating?: unknown
      title?: unknown
      content?: unknown
      referencedProductId?: unknown
    }
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
    }

    const productId = typeof body.productId === 'string' ? body.productId.trim() : ''
    const reviewerName = typeof body.reviewerName === 'string' ? body.reviewerName.trim() : ''
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    const content = typeof body.content === 'string' ? body.content.trim() : ''
    const referencedProductId = typeof body.referencedProductId === 'string' ? body.referencedProductId.trim() : ''

    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(productId) ||
      reviewerName.length < 2 ||
      reviewerName.length > 80 ||
      content.length < 5 ||
      content.length > 2000 ||
      title.length > 120 ||
      typeof body.rating !== 'number' ||
      !Number.isInteger(body.rating) ||
      Number(body.rating) < 1 ||
      Number(body.rating) > 5 ||
      (referencedProductId !== '' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(referencedProductId))
    ) {
      return NextResponse.json({ error: 'Faltan datos obligatorios' }, { status: 400 })
    }

    const { data: product, error: productError } = await supabaseServer
      .from('products')
      .select('brand_id')
      .eq('id', productId)
      .maybeSingle()

    if (productError || !product?.brand_id) {
      return NextResponse.json({ error: 'Producto no encontrado' }, { status: 404 })
    }

    const { error } = await supabaseServer.from('reviews').insert({
      product_id: productId,
      brand_id: product.brand_id,
      reviewer_name: reviewerName,
      rating: Math.max(1, Math.min(5, Math.round(body.rating))),
      title: title || null,
      content,
      referenced_product_id: referencedProductId || null,
      verified_purchase: false,
      helpful_count: 0,
    })

    if (error) {
      console.error('reviews insert failed', error)
      return NextResponse.json({ error: 'No se pudo guardar la reseña.' }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('api/reviews POST', error)
    return NextResponse.json({ error: 'Error al guardar reseña' }, { status: 500 })
  }
}
