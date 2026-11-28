import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { normalizeEmail } from '@/lib/seller-identity'
import { checkDistributedRateLimit, clientIp } from '@/lib/rate-limit-ip'
import {
  createSellerSession,
  fetchSellerUserById,
  setSellerSessionCookie,
  verifySellerPassword,
} from '@/lib/seller-session-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function POST(request: NextRequest) {
  const contentLength = Number(request.headers.get('content-length') ?? 0)
  if (contentLength > 4096) {
    return NextResponse.json({ error: 'Solicitud demasiado grande.' }, { status: 413 })
  }

  try {
    const limit = await checkDistributedRateLimit(`seller-login-ip:${clientIp(request)}`, 10, 15 * 60_000)
    if (!limit.ok) {
      return NextResponse.json(
        { error: 'Demasiados intentos. Espera un momento e inténtalo de nuevo.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
      )
    }
  } catch (error) {
    console.error('seller login rate limit unavailable', error)
    return NextResponse.json({ error: 'Inicio de sesión temporalmente no disponible.' }, { status: 503 })
  }

  let body: { email?: string; password?: string } = {}
  try {
    body = (await request.json()) as { email?: string; password?: string }
  } catch {
    return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
  }

  const email = body.email?.trim() ? normalizeEmail(body.email) : ''
  const password = body.password ?? ''

  if (!email || email.length > 254 || !EMAIL_PATTERN.test(email) || !password || password.length > 256) {
    return NextResponse.json({ error: 'Correo o contraseña inválidos.' }, { status: 400 })
  }

  try {
    const accountLimit = await checkDistributedRateLimit(`seller-login-account:${email}`, 8, 15 * 60_000)
    if (!accountLimit.ok) {
      return NextResponse.json(
        { error: 'Demasiados intentos. Espera un momento e inténtalo de nuevo.' },
        { status: 429, headers: { 'Retry-After': String(accountLimit.retryAfterSeconds) } },
      )
    }
  } catch (error) {
    console.error('seller login account rate limit unavailable', error)
    return NextResponse.json({ error: 'Inicio de sesión temporalmente no disponible.' }, { status: 503 })
  }

  try {
    const { data: credentials, error } = await supabaseServer
      .from('seller_auth_credentials')
      .select('seller_id, email, password_hash')
      .eq('email', email)
      .maybeSingle()

    if (error || !credentials?.seller_id) {
      return NextResponse.json({ error: 'Correo o contraseña incorrectos.' }, { status: 401 })
    }

    if (!(await verifySellerPassword(password, credentials.password_hash))) {
      return NextResponse.json({ error: 'Correo o contraseña incorrectos.' }, { status: 401 })
    }

    const sellerData = await fetchSellerUserById(credentials.seller_id)
    if (!sellerData) {
      return NextResponse.json({ error: 'No se pudo iniciar la sesión del vendedor.' }, { status: 500 })
    }

    const { sessionToken } = await createSellerSession(credentials.seller_id)
    const response = NextResponse.json({ ok: true, seller: sellerData.seller })
    setSellerSessionCookie(response, sessionToken)
    return response
  } catch (error) {
    console.error('seller login failed', error)
    return NextResponse.json({ error: 'No se pudo iniciar la sesión del vendedor.' }, { status: 500 })
  }
}
