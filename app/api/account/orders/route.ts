import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { normalizeBuyerOrderStatus } from '@/lib/order-visibility'
import { checkDistributedRateLimit, clientIp } from '@/lib/rate-limit-ip'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const TOKEN_PATTERN = /^[0-9a-f]{64}$/i

type OrderToken = { orderId: string; token: string }

export async function POST(request: NextRequest) {
  const contentLength = Number(request.headers.get('content-length') ?? 0)
  if (contentLength > 32_768) {
    return NextResponse.json({ error: 'Solicitud demasiado grande.' }, { status: 413 })
  }

  try {
    const limit = await checkDistributedRateLimit(`account-orders:${clientIp(request)}`, 20, 10 * 60_000)
    if (!limit.ok) {
      return NextResponse.json(
        { error: 'Demasiadas consultas. Inténtalo más tarde.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
      )
    }

    const body = await request.json() as { tokens?: unknown }
    if (!Array.isArray(body.tokens) || body.tokens.length > 100) {
      return NextResponse.json({ error: 'Lista de acceso inválida.' }, { status: 400 })
    }

    const tokens = body.tokens as OrderToken[]
    if (tokens.some((entry) =>
      !entry ||
      typeof entry.orderId !== 'string' ||
      !UUID_PATTERN.test(entry.orderId) ||
      typeof entry.token !== 'string' ||
      !TOKEN_PATTERN.test(entry.token)
    )) {
      return NextResponse.json({ error: 'Lista de acceso inválida.' }, { status: 400 })
    }

    if (tokens.length === 0) {
      return NextResponse.json({ orders: [] })
    }

    const tokenByOrderId = new Map(tokens.map((entry) => [entry.orderId, entry.token]))
    const { data: rows, error } = await supabaseServer
      .from('orders')
      .select('id, buyer_access_token_hash, buyer_name, buyer_phone, shipping_address, items, total, payment_status, order_status, created_at, updated_at')
      .in('id', Array.from(tokenByOrderId.keys()))
      .order('created_at', { ascending: false })

    if (error) {
      console.error('account orders query failed', error)
      return NextResponse.json({ error: 'No se pudieron cargar tus pedidos.' }, { status: 500 })
    }

    const orders = (rows ?? [])
      .filter((order) => {
        const token = tokenByOrderId.get(order.id)
        const storedHash = order.buyer_access_token_hash
        if (!token || typeof storedHash !== 'string' || !TOKEN_PATTERN.test(storedHash)) return false
        const expected = Buffer.from(storedHash, 'hex')
        const received = crypto.createHash('sha256').update(token).digest()
        return crypto.timingSafeEqual(expected, received)
      })
      .map((order) => ({
        id: order.id,
        date: order.created_at,
        status: normalizeBuyerOrderStatus(order.order_status, order.payment_status) as 'pending' | 'shipped' | 'delivered',
        items: (Array.isArray(order.items) ? order.items : []).map((item: {
          product_id?: string
          product_name?: string
          quantity?: number
          price?: number
          product_image?: string
        }) => ({
          productId: item.product_id ?? '',
          name: item.product_name ?? 'Producto',
          quantity: Number(item.quantity ?? 1),
          price: Number(item.price ?? 0),
          image: item.product_image ?? '',
        })),
        total: Number(order.total ?? 0),
        shippingAddress: {
          id: order.id,
          label: 'Envío',
          fullName: String(order.buyer_name ?? ''),
          street: order.shipping_address?.street ?? '',
          city: order.shipping_address?.city ?? '',
          state: order.shipping_address?.state ?? '',
          zipCode: order.shipping_address?.zip ?? '',
          country: order.shipping_address?.country ?? '',
          phone: order.buyer_phone ?? '',
          isDefault: true,
        },
      }))

    return NextResponse.json({ orders })
  } catch (error) {
    console.error('account orders fetch error', error)
    return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
  }
}

export async function GET() {
  return NextResponse.json({ error: 'Method not allowed.' }, { status: 405 })
}
