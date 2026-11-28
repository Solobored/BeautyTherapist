import { NextRequest, NextResponse } from 'next/server'
import { getPayment, verifyWebhookSignature } from '@/lib/mercadopago'
import { getValidSellerAccessToken } from '@/lib/mercadopago-oauth'
import { supabaseServer } from '@/lib/supabase-server'
import { applyApprovedPaymentToOrder, applyRejectedPaymentToOrder } from '@/lib/order-payment'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type MpWebhookBody = {
  type?: string
  action?: string
  user_id?: string | number
  data?: { id?: string }
}

export async function POST(request: NextRequest) {
  const secret = process.env.MERCADOPAGO_WEBHOOK_SECRET?.trim()
  if (!secret) {
    console.error('mercadopago webhook secret is not configured')
    return NextResponse.json({ error: 'Webhook no configurado.' }, { status: 503 })
  }

  const contentLength = Number(request.headers.get('content-length') ?? 0)
  if (contentLength > 32_768) {
    return NextResponse.json({ error: 'Solicitud demasiado grande.' }, { status: 413 })
  }

  const raw = await request.text()
  if (raw.length > 32_768) {
    return NextResponse.json({ error: 'Solicitud demasiado grande.' }, { status: 413 })
  }

  let body: MpWebhookBody
  try {
    body = JSON.parse(raw) as MpWebhookBody
  } catch {
    return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
  }

  const paymentId = typeof body.data?.id === 'string' || typeof body.data?.id === 'number'
    ? String(body.data.id)
    : ''
  if (!/^\d{1,30}$/.test(paymentId)) {
    return NextResponse.json({ error: 'Identificador de pago inválido.' }, { status: 400 })
  }

  const signatureValid = verifyWebhookSignature(
    paymentId,
    request.headers.get('x-signature'),
    request.headers.get('x-request-id'),
  )
  if (!signatureValid) {
    return NextResponse.json({ error: 'Firma inválida.' }, { status: 401 })
  }

  if (body.type && body.type !== 'payment' && !body.action?.includes('payment')) {
    return NextResponse.json({ received: true })
  }

  try {
    let accessTokenForFetch: string | undefined
    if (body.user_id) {
      const { data: sellerRow } = await supabaseServer
        .from('mercadopago_seller_accounts')
        .select('brand_id')
        .eq('mp_user_id', String(body.user_id))
        .is('disconnected_at', null)
        .maybeSingle()

      if (sellerRow?.brand_id) {
        accessTokenForFetch = (await getValidSellerAccessToken(sellerRow.brand_id)) ?? undefined
      }
    }

    const payment = await getPayment(String(paymentId), accessTokenForFetch)
    const orderId = payment.external_reference || payment.metadata?.order_id
    if (!orderId) {
      console.error('mercadopago payment is missing an order reference', paymentId)
      return NextResponse.json({ received: true })
    }

    if (payment.status === 'approved') {
      const result = await applyApprovedPaymentToOrder(orderId, payment)
      if (!result.ok) {
        console.error('mercadopago approved payment was not applied', { orderId, paymentId })
        if (result.reason === 'database_update_failed' || result.reason === 'order_not_found') {
          return NextResponse.json({ error: 'No se pudo procesar el pago.' }, { status: 500 })
        }
        return NextResponse.json({ received: true, applied: false })
      }
      return NextResponse.json({ ok: true })
    }

    if (payment.status === 'rejected' || payment.status === 'cancelled') {
      const result = await applyRejectedPaymentToOrder(orderId, String(payment.id))
      if (!result.ok) {
        return NextResponse.json({ error: 'No se pudo procesar el pago.' }, { status: 500 })
      }
      return NextResponse.json({ ok: true })
    }
  } catch (e) {
    console.error('mercadopago webhook', e)
    return NextResponse.json({ error: 'Error temporal al procesar el pago.' }, { status: 500 })
  }

  return NextResponse.json({ received: true })
}

export async function GET() {
  return NextResponse.json({ error: 'Method not allowed' }, { status: 405 })
}
