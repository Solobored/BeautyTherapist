import { NextRequest, NextResponse } from 'next/server'
import { getPayment, searchLatestPaymentByExternalReference } from '@/lib/mercadopago'
import { supabaseServer } from '@/lib/supabase-server'
import {
  applyApprovedPaymentToOrder,
  applyRejectedPaymentToOrder,
  ensureApprovedOrderNotifications,
} from '@/lib/order-payment'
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

    const limit = await checkDistributedRateLimit(`checkout-confirm:${clientIp(request)}`, 20, 10 * 60_000)
    if (!limit.ok) {
      return NextResponse.json(
        { error: 'Demasiadas consultas. Inténtalo más tarde.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
      )
    }

    let body: {
      orderId?: string
      paymentId?: string
      orderAccessToken?: string
    }
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
    }

    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : ''
    const paymentId = typeof body.paymentId === 'string' ? body.paymentId.trim() : ''
    const orderAccessToken = typeof body.orderAccessToken === 'string' ? body.orderAccessToken : ''

    if (!orderId || !orderAccessToken) {
      return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
    }
    if (paymentId && !/^\d{1,30}$/.test(paymentId)) {
      return NextResponse.json({ error: 'Identificador de pago inválido.' }, { status: 400 })
    }

    if (!(await verifyOrderAccess(orderId, orderAccessToken))) {
      return NextResponse.json({ error: 'No autorizado.' }, { status: 403 })
    }

    const { data: order, error } = await supabaseServer
      .from('orders')
      .select('id, payment_status, order_status, mercadopago_payment_id')
      .eq('id', orderId)
      .maybeSingle()

    if (error) {
      console.error('checkout confirm order lookup failed', error)
      return NextResponse.json({ error: 'No se pudo consultar el pedido.' }, { status: 500 })
    }

    if (!order) {
      return NextResponse.json({ error: 'Pedido no encontrado.' }, { status: 404 })
    }

    const normalizedPaymentStatus = String(order.payment_status || '').toLowerCase()
    if (normalizedPaymentStatus === 'completed') {
      await ensureApprovedOrderNotifications(orderId)
      return NextResponse.json({
        ok: true,
        status: normalizedPaymentStatus === 'completed' ? 'approved' : 'pending',
        alreadyConfirmed: true,
      })
    }

    const storedPaymentId = (order as { mercadopago_payment_id?: string | null }).mercadopago_payment_id
    const resolvedPayment =
      paymentId || storedPaymentId
        ? await getPayment(paymentId || String(storedPaymentId))
        : await searchLatestPaymentByExternalReference(orderId)

    if (!resolvedPayment) {
      return NextResponse.json({
        ok: true,
        status: String(order.payment_status || 'pending').toLowerCase(),
      })
    }

    const payment = resolvedPayment
    const paymentOrderId = payment.external_reference || payment.metadata?.order_id

    if (paymentOrderId !== orderId) {
      return NextResponse.json({ error: 'El pago no coincide con el pedido.' }, { status: 400 })
    }

    if (payment.status === 'approved') {
      const applied = await applyApprovedPaymentToOrder(orderId, payment)
      if (!applied.ok) {
        return NextResponse.json({ error: 'No se pudo validar el pago con el total del pedido.' }, { status: 409 })
      }
      return NextResponse.json({ ok: true, status: 'approved' })
    }

    if (payment.status === 'rejected' || payment.status === 'cancelled') {
      await applyRejectedPaymentToOrder(orderId, String(payment.id))
      return NextResponse.json({ ok: true, status: payment.status })
    }

    return NextResponse.json({ ok: true, status: payment.status })
  } catch (error) {
    console.error('checkout confirm', error)
    return NextResponse.json({ error: 'Error interno al confirmar el pedido.' }, { status: 500 })
  }
}
