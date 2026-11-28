import { NextRequest, NextResponse } from 'next/server'
import { validateCouponForCheckout } from '@/lib/coupons'
import { checkDistributedRateLimit, clientIp } from '@/lib/rate-limit-ip'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  try {
    const limit = await checkDistributedRateLimit(`coupon-validate:${clientIp(request)}`, 20, 60_000)
    if (!limit.ok) {
      return NextResponse.json(
        { error: 'Demasiadas consultas. Inténtalo más tarde.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
      )
    }

    const contentLength = Number(request.headers.get('content-length') ?? 0)
    if (contentLength > 32_768) {
      return NextResponse.json({ error: 'Solicitud demasiado grande.' }, { status: 413 })
    }

    const rawBody = await request.json().catch(() => null)
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
    }

    const body = rawBody as {
      code?: string
      subtotal?: number
      shippingCost?: number
      buyerEmail?: string
      items?: unknown[]
    }
    if (!Array.isArray(body.items ?? []) || (body.items?.length ?? 0) > 100) {
      return NextResponse.json({ error: 'Lista de productos inválida.' }, { status: 400 })
    }
    const items = (body.items ?? []) as unknown[]
    if (items.some((item) => !item || typeof item !== 'object' || Array.isArray(item) || typeof (item as { productId?: unknown }).productId !== 'string')) {
      return NextResponse.json({ error: 'Lista de productos inválida.' }, { status: 400 })
    }

    const result = await validateCouponForCheckout({
      code: body.code ?? '',
      subtotal: Number(body.subtotal ?? 0),
      shippingCost: Number(body.shippingCost ?? 0),
      buyerEmail: body.buyerEmail ?? '',
      userId: null,
      productIds: items.map((item) => (item as { productId: string }).productId).filter(Boolean),
    })

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status ?? 400 })
    }

    return NextResponse.json(result)
  } catch (error) {
    console.error('coupon validate', error)
    return NextResponse.json({ error: 'No se pudo validar el cupón.' }, { status: 500 })
  }
}

export async function GET() {
  return NextResponse.json({ error: 'Method not allowed' }, { status: 405 })
}
