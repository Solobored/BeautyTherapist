import { NextRequest, NextResponse } from 'next/server'
import { isChileCountry } from '@/lib/shipping'
import { resolveChileCheckoutShippingQuote } from '@/lib/shipping-checkout-server'
import type { ChileDeliveryChannel } from '@/lib/chile-shipping'
import { checkDistributedRateLimit, clientIp } from '@/lib/rate-limit-ip'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  try {
    const limit = await checkDistributedRateLimit(`shipping-quote:${clientIp(request)}`, 30, 60_000)
    if (!limit.ok) {
      return NextResponse.json(
        { error: 'Demasiadas cotizaciones. Inténtalo más tarde.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
      )
    }

    const contentLength = Number(request.headers.get('content-length') ?? 0)
    if (contentLength > 32_768) {
      return NextResponse.json({ error: 'Solicitud demasiado grande.' }, { status: 413 })
    }

    const body = await request.json()
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
    }
    const country = String(body.country ?? 'Chile').trim()
    const regionCode = String(body.chileRegionCode ?? '').trim()
    const channel = body.chileDeliveryChannel === 'punto' ? 'punto' : ('domicilio' as ChileDeliveryChannel)
    const items = (body.items ?? []) as { productId?: string; quantity?: number }[]
    if (!Array.isArray(items) || items.length > 100) {
      return NextResponse.json({ error: 'Lista de productos inválida.' }, { status: 400 })
    }
    if (items.some((item) => !item || typeof item !== 'object')) {
      return NextResponse.json({ error: 'Lista de productos inválida.' }, { status: 400 })
    }

    if (!isChileCountry(country)) {
      return NextResponse.json(
        { error: 'Cotización por peso/región solo aplica a Chile.' },
        { status: 400 }
      )
    }

    if (!regionCode) {
      return NextResponse.json({ error: 'Indica la región de destino.' }, { status: 400 })
    }

    const cartItems = items
      .filter((i) => i.productId && i.quantity && i.quantity > 0)
      .map((i) => ({ productId: String(i.productId), quantity: Math.floor(Number(i.quantity)) }))

    if (cartItems.length === 0) {
      return NextResponse.json({ error: 'Sin productos para cotizar.' }, { status: 400 })
    }

    const quoteResult = await resolveChileCheckoutShippingQuote({
      chileRegionCode: regionCode,
      chileDeliveryChannel: channel,
      cartItems,
    })

    if (!quoteResult.ok) {
      return NextResponse.json({ error: quoteResult.error }, { status: 400 })
    }

    return NextResponse.json(quoteResult.quote)
  } catch (e) {
    console.error('shipping-quote', e)
    return NextResponse.json({ error: 'Error al cotizar envío' }, { status: 500 })
  }
}
