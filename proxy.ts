import crypto from 'node:crypto'
import { createServerClient } from '@supabase/ssr'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

export async function proxy(request: NextRequest) {
  const nonce = crypto.randomBytes(16).toString('base64')
  const isDev = process.env.NODE_ENV !== 'production'
  const requestHeaders = new Headers(request.headers)
  const contentSecurityPolicy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' https://www.googletagmanager.com${isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://res.cloudinary.com https://images.unsplash.com https://*.supabase.co https://*.tile.openstreetmap.org https://cdnjs.cloudflare.com https://*.google-analytics.com",
    "font-src 'self' data:",
    `connect-src 'self' https://*.supabase.co https://api.cloudinary.com https://api.mercadopago.com https://nominatim.openstreetmap.org https://vitals.vercel-insights.com https://*.google-analytics.com https://www.googletagmanager.com${isDev ? ' ws: http://localhost:*' : ''}`,
    "frame-src 'self' https://www.mercadopago.com https://*.mercadopago.com",
    "media-src 'self' blob: https://res.cloudinary.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' https://www.mercadopago.com https://*.mercadopago.com",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ['upgrade-insecure-requests']),
  ].join('; ')
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('Content-Security-Policy', contentSecurityPolicy)

  const nextResponse = () => NextResponse.next({ request: { headers: requestHeaders } })
  let response = nextResponse()

  if (
    request.nextUrl.pathname.startsWith('/api/seller/') &&
    !['GET', 'HEAD', 'OPTIONS'].includes(request.method)
  ) {
    const origin = request.headers.get('origin')
    const fetchSite = request.headers.get('sec-fetch-site')
    let sameOrigin = false
    try {
      sameOrigin = Boolean(origin) && new URL(origin!).origin === request.nextUrl.origin
    } catch {
      sameOrigin = false
    }

    if (!sameOrigin || fetchSite === 'cross-site') {
      return NextResponse.json({ error: 'Solicitud de origen no autorizado.' }, { status: 403 })
    }
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  const supabaseAnonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim()

  if (!supabaseUrl || !supabaseAnonKey) {
    if (request.nextUrl.pathname.startsWith('/api/')) {
      response = NextResponse.json({ error: 'Servicio temporalmente no disponible.' }, { status: 503 })
    }
  } else {
    const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          requestHeaders.set('cookie', request.cookies.toString())
          response = nextResponse()
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options)
          })
        },
      },
    })

    const { error } = await supabase.auth.getUser()
    if (error && error.name !== 'AuthSessionMissingError') {
      console.warn('proxy Supabase session refresh failed', error.message)
    }
  }

  response.headers.set('X-Frame-Options', 'DENY')
  response.headers.set('X-Content-Type-Options', 'nosniff')
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)')
  response.headers.set('X-DNS-Prefetch-Control', 'on')
  response.headers.set('Content-Security-Policy', contentSecurityPolicy)

  if (request.nextUrl.pathname.startsWith('/api/')) {
    response.headers.set('Cache-Control', 'no-store')
  }

  return response
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)'],
}
