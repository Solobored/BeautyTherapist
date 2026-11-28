import { NextRequest, NextResponse } from 'next/server'
import crypto from 'node:crypto'
import { exchangeCodeForToken, saveSellerAccount } from '@/lib/mercadopago-oauth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const stateCookiePath = '/api/seller/mercadopago/connect/callback'

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code')
  const state = request.nextUrl.searchParams.get('state')
  const errorParam = request.nextUrl.searchParams.get('error')

  const redirectDashboard = (status: 'ok' | 'error', message?: string) => {
    const url = new URL('/seller/dashboard', request.url)
    url.searchParams.set('mp_connect', status)
    if (message) url.searchParams.set('mp_connect_msg', message)
    url.hash = 'mi-marca'
    const response = NextResponse.redirect(url)
    response.cookies.set('mp_oauth_state', '', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: stateCookiePath,
      maxAge: 0,
    })
    return response
  }

  if (errorParam) return redirectDashboard('error', 'authorization_denied')
  if (!code || !state) return redirectDashboard('error', 'missing_code_or_state')

  let brandId: string
  try {
    if (state.length > 2048) throw new Error('state too large')
    const decoded = JSON.parse(Buffer.from(state, 'base64url').toString('utf8')) as {
      brandId: string
      nonce: string
      issuedAt: number
      signature: string
    }
    const secret = process.env.MERCADOPAGO_MARKETPLACE_CLIENT_SECRET?.trim()
    const cookieNonce = request.cookies.get('mp_oauth_state')?.value
    if (
      !secret ||
      typeof decoded.brandId !== 'string' ||
      typeof decoded.nonce !== 'string' ||
      !/^[0-9a-f]{32}$/i.test(decoded.nonce) ||
      decoded.nonce !== cookieNonce ||
      typeof decoded.issuedAt !== 'number' ||
      !Number.isSafeInteger(decoded.issuedAt) ||
      Date.now() - decoded.issuedAt > 10 * 60 * 1000 ||
      Date.now() < decoded.issuedAt - 30_000 ||
      typeof decoded.signature !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(decoded.signature)
    ) {
      throw new Error('invalid state')
    }

    const expected = crypto
      .createHmac('sha256', secret)
      .update(`${decoded.brandId}:${decoded.nonce}:${decoded.issuedAt}`)
      .digest()
    const received = Buffer.from(decoded.signature, 'hex')
    if (received.length !== expected.length || !crypto.timingSafeEqual(expected, received)) {
      throw new Error('invalid state signature')
    }
    brandId = decoded.brandId
  } catch {
    return redirectDashboard('error', 'invalid_state')
  }

  try {
    const token = await exchangeCodeForToken(code)
    await saveSellerAccount(brandId, token)
    return redirectDashboard('ok')
  } catch (err) {
    console.error('mercadopago oauth callback error', err)
    return redirectDashboard('error', 'token_exchange_failed')
  }
}
