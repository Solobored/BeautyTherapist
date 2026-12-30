import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { normalizeEmail } from '@/lib/seller-identity'
import { brandNameToSlug } from '@/lib/seller-utils'
import { checkDistributedRateLimit, clientIp } from '@/lib/rate-limit-ip'
import {
  createSellerSession,
  fetchSellerUserById,
  hashSellerPassword,
  setSellerSessionCookie,
} from '@/lib/seller-session-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function POST(request: NextRequest) {
  const contentLength = Number(request.headers.get('content-length') ?? 0)
  if (contentLength > 8192) {
    return NextResponse.json({ error: 'Solicitud demasiado grande.' }, { status: 413 })
  }

  const origin = request.headers.get('origin')
  if (origin) {
    try {
      if (new URL(origin).origin !== request.nextUrl.origin) {
        return NextResponse.json({ error: 'Origen de solicitud no válido.' }, { status: 403 })
      }
    } catch {
      return NextResponse.json({ error: 'Origen de solicitud no válido.' }, { status: 403 })
    }
  }

  try {
    const limit = await checkDistributedRateLimit(`seller-register-ip:${clientIp(request)}`, 4, 60 * 60_000)
    if (!limit.ok) {
      return NextResponse.json(
        { error: 'Se alcanzó el límite de registros. Inténtalo más tarde.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
      )
    }
  } catch (error) {
    console.error('seller registration rate limit unavailable', error)
    return NextResponse.json({ error: 'Registro temporalmente no disponible.' }, { status: 503 })
  }

  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
  }

  const brandName = typeof body.brandName === 'string' ? body.brandName.trim() : ''
  const ownerName = typeof body.ownerName === 'string' ? body.ownerName.trim() : ''
  const email = typeof body.email === 'string' ? normalizeEmail(body.email) : ''
  const password = typeof body.password === 'string' ? body.password : ''
  const phone = typeof body.phone === 'string' ? body.phone.trim() : ''
  const country = typeof body.country === 'string' ? body.country.trim() : ''
  const description = typeof body.brandDescription === 'string' ? body.brandDescription.trim() : ''
  const category = ['skincare', 'makeup', 'both'].includes(body.category) ? body.category : 'both'
  const brandSlug = brandNameToSlug(brandName)

  if (
    brandName.length < 2 || brandName.length > 120 || !brandSlug ||
    ownerName.length < 2 || ownerName.length > 120 ||
    email.length > 254 || !EMAIL_PATTERN.test(email) ||
    password.length !== 10 ||
    phone.length > 40 || country.length < 2 || country.length > 100 ||
    description.length > 2000
  ) {
    return NextResponse.json({ error: 'Revisa los datos. La contraseña debe tener exactamente 10 caracteres.' }, { status: 400 })
  }

  const { data: existingBrand, error: brandLookupError } = await supabaseServer
    .from('brands')
    .select('id')
    .eq('brand_slug', brandSlug)
    .maybeSingle()
  if (brandLookupError) {
    console.error('seller registration brand lookup failed', brandLookupError)
    return NextResponse.json({ error: 'No se pudo validar el nombre de la marca.' }, { status: 503 })
  }
  if (existingBrand) {
    return NextResponse.json({ error: 'Ese nombre de marca ya está en uso. Elige otro.' }, { status: 409 })
  }

  const passwordHash = await hashSellerPassword(password)
  const { data: createdUser, error: createUserError } = await supabaseServer.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: ownerName },
  })
  if (createUserError || !createdUser.user?.id) {
    const duplicate = /already|registered|exists|duplicate/i.test(createUserError?.message ?? '')
    if (!duplicate) console.error('seller registration auth user creation failed', createUserError)
    return NextResponse.json(
      { error: duplicate ? 'Ese correo ya está registrado.' : 'No se pudo crear la cuenta de vendedor.' },
      { status: duplicate ? 409 : 500 },
    )
  }

  const sellerId = createdUser.user.id
  let setupStage = 'el perfil del vendedor'
  try {
    const { error: profileError } = await supabaseServer.from('profiles').insert({
      id: sellerId,
      user_type: 'seller',
      full_name: ownerName,
      email,
      phone: phone || null,
    })
    if (profileError) throw profileError

    setupStage = 'la marca'
    const { data: brand, error: createBrandError } = await supabaseServer
      .from('brands')
      .insert({ owner_id: sellerId, brand_name: brandName, brand_slug: brandSlug, description, category, is_active: true })
      .select('id')
      .single()
    if (createBrandError || !brand?.id) throw createBrandError ?? new Error('No se pudo crear la marca.')

    setupStage = 'las credenciales'
    const { error: credentialError } = await supabaseServer.from('seller_auth_credentials').insert({
      seller_id: sellerId,
      email,
      password_hash: passwordHash,
    })
    if (credentialError) throw credentialError

    setupStage = 'la sesión'
    const sellerData = await fetchSellerUserById(sellerId)
    if (!sellerData) throw new Error('No se pudo cargar la cuenta recién creada.')
    const { sessionToken } = await createSellerSession(sellerId)
    const response = NextResponse.json({ ok: true, seller: sellerData.seller }, { status: 201 })
    setSellerSessionCookie(response, sessionToken)
    return response
  } catch (error) {
    console.error('seller registration setup failed', { stage: setupStage, error })
    await supabaseServer.auth.admin.deleteUser(sellerId).catch((cleanupError) => {
      console.error('seller registration cleanup failed', cleanupError)
    })
    return NextResponse.json({ error: 'No se pudo guardar ' + setupStage + '. Comprueba los datos o inténtalo de nuevo.' }, { status: 500 })
  }
}
