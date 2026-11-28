import { NextRequest, NextResponse } from 'next/server'
import crypto from 'node:crypto'
import { getSellerSessionFromRequest } from '@/lib/seller-session-server'
import { buildAuthorizationUrl } from '@/lib/mercadopago-oauth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const session = await getSellerSessionFromRequest(request)
  if (!session) {
    return NextResponse.json({ error: 'Sesión de vendedor no válida.' }, { status: 401 })
  }

  const secret = process.env.MERCADOPAGO_MARKETPLACE_CLIENT_SECRET?.trim()
  if (
    !secret ||
    !process.env.MERCADOPAGO_MARKETPLACE_CLIENT_ID?.trim() ||
    !process.env.MERCADOPAGO_MARKETPLACE_REDIRECT_URI?.trim()
  ) {
    return NextResponse.json({ error: 'Mercado Pago no está configurado.' }, { status: 503 })
  }

  const nonce = crypto.randomBytes(16).toString('hex')
  const issuedAt = Date.now()
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${session.brandId}:${nonce}:${issuedAt}`)
    .digest('hex')
  const state = Buffer.from(JSON.stringify({ brandId: session.brandId, nonce, issuedAt, signature })).toString('base64url')

  const response = NextResponse.redirect(buildAuthorizationUrl(state))
  response.cookies.set('mp_oauth_state', nonce, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/seller/mercadopago/connect/callback',
    maxAge: 600,
  })
  return response
}
