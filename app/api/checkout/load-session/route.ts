import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { checkDistributedRateLimit, clientIp } from '@/lib/rate-limit-ip'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export async function GET(request: NextRequest) {
  try {
    const limit = await checkDistributedRateLimit(`checkout-load-session:${clientIp(request)}`, 30, 15 * 60_000)
    if (!limit.ok) {
      return NextResponse.json(
        { error: 'Demasiadas consultas. Inténtalo más tarde.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
      )
    }

    const token = request.nextUrl.searchParams.get('token') ?? ''
    if (!TOKEN_PATTERN.test(token)) {
      return NextResponse.json({ error: 'Sesión no encontrada o expirada.' }, { status: 404 })
    }

    const { data, error } = await supabaseServer
      .from('shared_checkout_sessions')
      .select('session_data, expires_at, accessed_count')
      .eq('token', token)
      .maybeSingle()

    if (error) {
      console.error('checkout shared session lookup failed', error)
      return NextResponse.json({ error: 'No se pudo cargar la sesión.' }, { status: 503 })
    }

    if (!data || Date.parse(data.expires_at) <= Date.now()) {
      return NextResponse.json({ error: 'Sesión no encontrada o expirada.' }, { status: 404 })
    }

    const storedItems = data.session_data?.items
    if (!Array.isArray(storedItems) || storedItems.length < 1 || storedItems.length > 30) {
      return NextResponse.json({ error: 'La sesión guardada no es válida.' }, { status: 400 })
    }

    const quantities = new Map<string, number>()
    for (const item of storedItems) {
      if (
        !item ||
        typeof item.id !== 'string' ||
        !UUID_PATTERN.test(item.id) ||
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        item.quantity > 50
      ) {
        return NextResponse.json({ error: 'La sesión guardada no es válida.' }, { status: 400 })
      }
      quantities.set(item.id, item.quantity)
    }

    const productIds = Array.from(quantities.keys())
    const { data: products, error: productsError } = await supabaseServer
      .from('products')
      .select('id, name_es, name_en, price, status')
      .in('id', productIds)

    if (productsError) {
      console.error('checkout shared products query failed', productsError)
      return NextResponse.json({ error: 'No se pudieron cargar los productos.' }, { status: 503 })
    }

    const productById = new Map((products ?? []).filter((product) => product.status === 'active').map((product) => [product.id, product]))
    const activeIds = Array.from(quantities.keys()).filter((id) => productById.has(id))
    if (activeIds.length === 0) {
      return NextResponse.json({ error: 'Los productos ya no están disponibles.' }, { status: 404 })
    }

    const { data: images, error: imagesError } = await supabaseServer
      .from('product_images')
      .select('product_id, url, is_primary, position')
      .in('product_id', activeIds)

    if (imagesError) {
      console.error('checkout shared images query failed', imagesError)
      return NextResponse.json({ error: 'No se pudieron cargar las imágenes.' }, { status: 503 })
    }

    const items = activeIds.map((id) => {
      const product = productById.get(id)
      const image = (images ?? [])
        .filter((entry) => entry.product_id === id)
        .sort((a, b) => Number(Boolean(b.is_primary)) - Number(Boolean(a.is_primary)) || (a.position ?? 0) - (b.position ?? 0))[0]
      return {
        id,
        name: product?.name_es || product?.name_en || 'Producto',
        nameEs: product?.name_es || product?.name_en || 'Producto',
        price: Number(product?.price ?? 0),
        image: typeof image?.url === 'string' ? image.url : '/placeholder.svg',
        quantity: quantities.get(id) ?? 1,
      }
    })

    const { error: updateError } = await supabaseServer
      .from('shared_checkout_sessions')
      .update({
        accessed_count: Number(data.accessed_count ?? 0) + 1,
        last_accessed_at: new Date().toISOString(),
      })
      .eq('token', token)

    if (updateError) {
      console.error('checkout shared session access update failed', updateError)
      return NextResponse.json({ error: 'No se pudo cargar la sesión.' }, { status: 503 })
    }

    return NextResponse.json({
      items,
      couponCode: typeof data.session_data?.couponCode === 'string' ? data.session_data.couponCode : null,
    })
  } catch (error) {
    console.error('checkout shared session load failed', error)
    return NextResponse.json({ error: 'No se pudo cargar la sesión.' }, { status: 503 })
  }
}
