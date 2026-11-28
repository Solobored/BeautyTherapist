import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { releaseCouponRedemptionForOrder } from '@/lib/coupons'
import { verifyOrderAccess } from '@/lib/order-access.server'
import { checkDistributedRateLimit, clientIp } from '@/lib/rate-limit-ip'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  try {
    const contentLength = Number(request.headers.get('content-length') ?? 0)
    if (contentLength > 4096) {
      return NextResponse.json({ error: 'Solicitud demasiado grande.' }, { status: 413 })
    }

    const limit = await checkDistributedRateLimit(`checkout-cancel:${clientIp(request)}`, 20, 10 * 60_000)
    if (!limit.ok) {
      return NextResponse.json(
        { error: 'Demasiadas consultas. Inténtalo más tarde.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
      )
    }

    let body: {
      orderId?: string
      status?: string
      orderAccessToken?: string
    }
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
    }
    const { orderId, status, orderAccessToken } = body

    if (typeof orderId !== 'string' || typeof orderAccessToken !== 'string') {
      return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
    }

    if (!(await verifyOrderAccess(orderId, orderAccessToken))) {
      return NextResponse.json({ error: 'No autorizado.' }, { status: 403 })
    }

    const { data, error } = await supabaseServer
      .from('orders')
      .update({
        payment_status: 'cancelled',
        order_status: 'cancelled',
        updated_at: new Date().toISOString(),
      })
      .eq('id', orderId)
      .in('payment_status', ['pending', 'failed'])
      .select('id')
      .maybeSingle()

    if (error) {
      console.error('checkout/cancel', error)
      return NextResponse.json({ error: 'No se pudo cancelar el pedido' }, { status: 500 })
    }

    if (data?.id) {
      await releaseCouponRedemptionForOrder(orderId)
    }

    return NextResponse.json({
      cancelled: Boolean(data?.id),
      reason: ['failure', 'pending', 'cancelled', 'canceled', 'back'].includes(status ?? '')
        ? status
        : 'user_returned',
    })
  } catch (e) {
    console.error('checkout/cancel', e)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}

export async function GET() {
  return NextResponse.json({ error: 'Method not allowed' }, { status: 405 })
}
