import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { createPreference } from '@/lib/mercadopago'
import { getValidSellerAccessToken } from '@/lib/mercadopago-oauth'
import { isChileCountry, type ShippingKind } from '@/lib/shipping'
import { resolveServerShippingClp } from '@/lib/shipping-checkout-server'
import { validateCommuneInRegion } from '@/lib/chile-regions-communes'
import type { ChileDeliveryChannel } from '@/lib/chile-shipping'
import { reserveCouponRedemptionForOrder, validateCouponForCheckout } from '@/lib/coupons'
import {
  assertMercadoPagoBackUrls,
  buildMercadoPagoCheckoutUrls,
  mercadoPagoAllowsAutoReturn,
  resolveMercadoPagoRuntimeMode,
} from '@/lib/mp-public-url'
import { checkDistributedRateLimit, clientIp } from '@/lib/rate-limit-ip'
import { createOrderAccessToken } from '@/lib/order-access.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export type CheckoutRequestBody = {
  items: Array<{
    productId: string
    quantity: number
  }>
  buyerEmail: string
  buyerName: string
  buyerPhone: string
  shippingAddress: {
    street: string
    city: string
    state: string
    zip: string
    country: string
    lat?: number
    lng?: number
  }
  shippingKind?: ShippingKind
  /** Envío Chile: región de destino (código) */
  chileRegionCode?: string
  /** domicilio | punto (Blue Express / retiro) */
  chileDeliveryChannel?: ChileDeliveryChannel
  couponCode?: string
  appointmentIds?: string[]
  bookingToken?: string
  /** Session-scoped, pseudonymous analytics id; sent only after analytics consent. */
  bmiVisitor?: string
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function mpInitPoint(pref: { init_point?: string; sandbox_init_point?: string }): string | null {
  const useSandbox = process.env.MERCADOPAGO_USE_SANDBOX === 'true'
  if (useSandbox) {
    return pref.sandbox_init_point || pref.init_point || null
  }
  return pref.init_point || pref.sandbox_init_point || null
}

export async function POST(request: NextRequest) {
  try {
    const contentLength = Number(request.headers.get('content-length') ?? 0)
    if (contentLength > 32_768) {
      return NextResponse.json({ error: 'Solicitud demasiado grande.' }, { status: 413 })
    }

    const rl = await checkDistributedRateLimit(`checkout:${clientIp(request)}`, 15, 10 * 60_000)
    if (!rl.ok) {
      return NextResponse.json(
        { error: 'Demasiados intentos. Espera un momento e inténtalo de nuevo.' },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } }
      )
    }

    if (!process.env.MERCADOPAGO_ACCESS_TOKEN?.trim()) {
      return NextResponse.json(
        {
          error:
            'Mercado Pago no está configurado. Define MERCADOPAGO_ACCESS_TOKEN en las variables de entorno del servidor.',
        },
        { status: 503 }
      )
    }

    let parsedBody: unknown
    try {
      parsedBody = await request.json()
    } catch {
      return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
    }

    if (!parsedBody || typeof parsedBody !== 'object') {
      return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
    }

    const body = parsedBody as CheckoutRequestBody
    const address = body.shippingAddress
    const email = typeof body.buyerEmail === 'string' ? body.buyerEmail.trim().toLowerCase() : ''
    const buyerName = typeof body.buyerName === 'string' ? body.buyerName.trim() : ''
    const buyerPhone = typeof body.buyerPhone === 'string' ? body.buyerPhone.trim() : ''

    const appointmentIds = Array.isArray(body.appointmentIds) ? body.appointmentIds : []
    const bookingToken = typeof body.bookingToken === 'string' ? body.bookingToken : ''
    if (appointmentIds.length > 3 || (appointmentIds.length > 0 && (!UUID_PATTERN.test(bookingToken) || !appointmentIds.every((id) => UUID_PATTERN.test(id))))) {
      return NextResponse.json({ error: 'El carrito contiene citas inválidas.' }, { status: 400 })
    }
    // Un pedido solo de servicios no necesita dirección ni envío
    const onlyServices = Array.isArray(body.items) && body.items.length === 0 && appointmentIds.length > 0

    if (
      !Array.isArray(body.items) ||
      (body.items.length < 1 && !onlyServices) ||
      body.items.length > 30 ||
      !EMAIL_PATTERN.test(email) ||
      email.length > 254 ||
      !buyerName ||
      buyerName.length > 120 ||
      buyerPhone.length > 40 ||
      !address ||
      typeof address !== 'object' ||
      (!onlyServices && !['street', 'city', 'state', 'zip', 'country'].every((field) => {
        const value = address[field as keyof typeof address]
        return typeof value === 'string' && value.trim().length > 0 && value.length <= 160
      })) ||
      !['national', 'international'].includes(body.shippingKind ?? 'national') ||
      (body.chileRegionCode != null && (typeof body.chileRegionCode !== 'string' || body.chileRegionCode.length > 12)) ||
      (body.chileDeliveryChannel != null && !['punto', 'domicilio', 'tienda'].includes(body.chileDeliveryChannel)) ||
      ((address.lat != null || address.lng != null) &&
        (typeof address.lat !== 'number' ||
          !Number.isFinite(address.lat) ||
          Math.abs(address.lat) > 90 ||
          typeof address.lng !== 'number' ||
          !Number.isFinite(address.lng) ||
          Math.abs(address.lng) > 180))
    ) {
      return NextResponse.json({ error: 'Revisa los datos del comprador y envío.' }, { status: 400 })
    }

    const quantities = new Map<string, number>()
    for (const item of body.items) {
      if (!item || !UUID_PATTERN.test(item.productId) || !Number.isInteger(item.quantity) || item.quantity < 1) {
        return NextResponse.json({ error: 'El carrito contiene productos inválidos.' }, { status: 400 })
      }
      const quantity = (quantities.get(item.productId) ?? 0) + item.quantity
      if (quantity > 50) {
        return NextResponse.json({ error: 'La cantidad solicitada supera el límite permitido.' }, { status: 400 })
      }
      quantities.set(item.productId, quantity)
    }

    if (body.couponCode != null && (typeof body.couponCode !== 'string' || body.couponCode.length > 80)) {
      return NextResponse.json({ error: 'Cupón inválido.' }, { status: 400 })
    }

    const cartItems = Array.from(quantities, ([productId, quantity]) => ({ productId, quantity }))
    const destinationIsChile = isChileCountry(address.country)
    const shippingKind: ShippingKind = destinationIsChile ? 'national' : 'international'
    const chileChannel: ChileDeliveryChannel | undefined =
      body.chileDeliveryChannel === 'punto' || body.chileDeliveryChannel === 'domicilio'
        ? body.chileDeliveryChannel
        : undefined

    if (
      !onlyServices &&
      destinationIsChile &&
      (!body.chileRegionCode?.trim() ||
        !validateCommuneInRegion(address.city.trim(), body.chileRegionCode.trim()))
    ) {
      return NextResponse.json(
        { error: 'La comuna no coincide con la región de envío seleccionada.' },
        { status: 400 }
      )
    }

    const storePickup = destinationIsChile && String(body.chileDeliveryChannel) === 'tienda'
    const shippingResolved = onlyServices || storePickup ? { ok: true as const, clp: 0 } : await resolveServerShippingClp({
      shippingKind,
      shippingAddress: { country: address.country.trim() },
      chileRegionCode: body.chileRegionCode,
      chileDeliveryChannel: chileChannel,
      cartItems,
    })

    if (!shippingResolved.ok) {
      return NextResponse.json({ error: shippingResolved.error }, { status: 400 })
    }

    const serverShipping = shippingResolved.clp
    const productIds = cartItems.map((item) => item.productId)
    const { data: products, error: productsError } = await supabaseServer
      .from('products')
      .select('id, brand_id, name_es, name_en, price, stock, status')
      .in('id', productIds)

    if (productsError) {
      console.error('checkout product query failed', productsError)
      return NextResponse.json({ error: 'No se pudieron validar los productos.' }, { status: 503 })
    }

    const productById = new Map((products ?? []).map((product) => [product.id, product]))
    if (productById.size !== productIds.length) {
      return NextResponse.json({ error: 'Uno o más productos ya no están disponibles.' }, { status: 404 })
    }

    const checkoutItems = cartItems.map((item) => {
      const product = productById.get(item.productId)
      if (!product || product.status !== 'active') {
        return null
      }
      if (Number(product.stock) < item.quantity) {
        return null
      }
      const price = Math.round(Number(product.price))
      if (!Number.isSafeInteger(price) || price <= 0 || price > 10_000_000) {
        return null
      }
      return {
        productId: item.productId,
        productName: String(product.name_es || product.name_en || 'Producto').slice(0, 127),
        productImage: '',
        quantity: item.quantity,
        price,
        brandId: String(product.brand_id),
      }
    })

    if (checkoutItems.some((item) => item === null)) {
      return NextResponse.json({ error: 'Uno o más productos ya no están disponibles en la cantidad solicitada.' }, { status: 409 })
    }

    const validCheckoutItems = checkoutItems as NonNullable<(typeof checkoutItems)[number]>[]
    const brandIds = Array.from(new Set(validCheckoutItems.map((item) => item.brandId)))
    const { data: held, error: heldError } = appointmentIds.length
      ? await supabaseServer
          .from('appointments')
          .select('id, brand_id, price, services(name)')
          .in('id', appointmentIds)
          .eq('holder_token', bookingToken)
          .eq('status', 'held')
          .gt('hold_expires_at', new Date().toISOString())
      : { data: [], error: null }
    if (heldError) {
      return NextResponse.json({ error: 'No se pudieron validar las citas.' }, { status: 503 })
    }
    const appointments = held ?? []
    if (appointments.length !== appointmentIds.length) {
      return NextResponse.json({ error: 'Tu reserva venció o ya no está disponible. Elige la hora nuevamente.' }, { status: 409 })
    }
    for (const a of appointments) if (!brandIds.includes(String(a.brand_id))) brandIds.push(String(a.brand_id))
    const servicesTotal = appointments.reduce((sum, a) => sum + Number(a.price), 0)

    if (storePickup && !onlyServices) {
      const { data: store } = await supabaseServer
        .from('brand_booking_settings')
        .select('allow_pickup')
        .eq('brand_id', brandIds[0])
        .maybeSingle()
      if (!store?.allow_pickup) {
        return NextResponse.json({ error: 'Esta tienda no ofrece retiro en el local.' }, { status: 400 })
      }
    }

    if (brandIds.length !== 1) {
      return NextResponse.json(
        { error: 'Por ahora no es posible pagar en un solo pedido productos de más de una tienda.' },
        { status: 400 }
      )
    }

    const { data: productImages, error: imagesError } = await supabaseServer
      .from('product_images')
      .select('product_id, url, is_primary, position')
      .in('product_id', productIds)

    if (imagesError) {
      console.error('checkout product image query failed', imagesError)
      return NextResponse.json({ error: 'No se pudieron validar las imágenes del producto.' }, { status: 503 })
    }

    for (const item of validCheckoutItems) {
      const image = (productImages ?? [])
        .filter((row) => row.product_id === item.productId)
        .sort((a, b) => Number(Boolean(b.is_primary)) - Number(Boolean(a.is_primary)) || (a.position ?? 0) - (b.position ?? 0))[0]
      item.productImage = typeof image?.url === 'string' ? image.url : ''
    }

    const serverSubtotal = validCheckoutItems.reduce((sum, item) => sum + item.price * item.quantity, 0)
    if (!Number.isSafeInteger(serverSubtotal) || serverSubtotal > 99_999_999) {
      return NextResponse.json({ error: 'El total del carrito supera el máximo permitido.' }, { status: 400 })
    }

    let validatedCoupon:
      | Awaited<ReturnType<typeof validateCouponForCheckout>>
      | null = null

    if (body.couponCode) {
      validatedCoupon = await validateCouponForCheckout({
        code: body.couponCode,
        subtotal: serverSubtotal,
        shippingCost: serverShipping,
        buyerEmail: email,
        userId: null,
        productIds,
      })

      if (!validatedCoupon.ok) {
        return NextResponse.json({ error: validatedCoupon.error }, { status: validatedCoupon.status ?? 400 })
      }
    }

    const discount = validatedCoupon?.ok ? validatedCoupon.discountAmount : 0
    const total = serverSubtotal + serverShipping - discount + servicesTotal
    if (!Number.isSafeInteger(total) || total <= 0) {
      return NextResponse.json({ error: 'El total del pedido debe ser mayor que cero.' }, { status: 400 })
    }

    const lat = address.lat
    const lng = address.lng
    const cleanAddress = {
      street: address.street.trim(),
      city: address.city.trim(),
      state: address.state.trim(),
      zip: address.zip.trim(),
      country: address.country.trim(),
      ...(typeof lat === 'number' && Number.isFinite(lat) && typeof lng === 'number' && Number.isFinite(lng)
        ? { lat, lng }
        : {}),
      shipping_kind: shippingKind,
      chile_region_code: body.chileRegionCode?.trim() ?? null,
      chile_delivery_channel: storePickup ? 'tienda' : chileChannel ?? null,
    }

    const { token: orderAccessToken, tokenHash: orderAccessTokenHash } = createOrderAccessToken()
    const { data: order, error: orderError } = await supabaseServer
      .from('orders')
      .insert({
        buyer_email: email,
        buyer_name: buyerName,
        buyer_phone: buyerPhone || null,
        user_id: null,
        buyer_access_token_hash: orderAccessTokenHash,
        bmi_visitor: typeof body.bmiVisitor === 'string' && UUID_PATTERN.test(body.bmiVisitor) ? body.bmiVisitor : null,
        shipping_address: cleanAddress,
        items: validCheckoutItems.map((item) => ({
          product_id: item.productId,
          product_name: item.productName,
          product_image: item.productImage,
          price: item.price,
          quantity: item.quantity,
        })),
        subtotal: serverSubtotal + servicesTotal,
        shipping_cost: serverShipping,
        discount,
        total,
        payment_method: 'mercadopago',
        payment_status: 'pending',
        order_status: 'pending',
        coupon_code: body.couponCode || null,
      })
      .select()
      .single()

    if (orderError || !order) {
      return NextResponse.json({ error: 'Unable to create order' }, { status: 500 })
    }

    if (appointmentIds.length) {
      // Enlaza las citas y extiende el plazo mientras se paga
      const { data: linked, error: linkError } = await supabaseServer
        .from('appointments')
        .update({ order_id: order.id, hold_expires_at: new Date(Date.now() + 30 * 60_000).toISOString() })
        .in('id', appointmentIds)
        .eq('holder_token', bookingToken)
        .eq('status', 'held')
        .is('order_id', null)
        .select('id')
      if (linkError || linked?.length !== appointmentIds.length) {
        await supabaseServer.from('orders').update({ payment_status: 'cancelled', order_status: 'cancelled' }).eq('id', order.id)
        return NextResponse.json({ error: 'Tu reserva venció. Elige la hora nuevamente.' }, { status: 409 })
      }
    }

    if (validatedCoupon?.ok) {
      const reserveResult = await reserveCouponRedemptionForOrder({
        couponId: validatedCoupon.coupon.id,
        orderId: order.id,
        buyerEmail: email,
        userId: null,
      })

      if (!reserveResult.ok) {
        await supabaseServer
          .from('orders')
          .update({
            payment_status: 'cancelled',
            order_status: 'cancelled',
            updated_at: new Date().toISOString(),
          })
          .eq('id', order.id)

        return NextResponse.json({ error: reserveResult.error }, { status: 409 })
      }
    }

    const sellerBrandId = brandIds[0] ?? null

    const productDiscount = Math.min(discount, serverSubtotal)
    const targetNet = serverSubtotal - productDiscount
    const chargedShipping = serverShipping - (discount - productDiscount)
    const netFactor = serverSubtotal > 0 ? targetNet / serverSubtotal : 1

    const mpItems: Array<{
      title: string
      quantity: number
      unit_price: number
      currency_id: string
      picture_url?: string
    }> = validCheckoutItems.map((item) => ({
      title: item.productName.slice(0, 127),
      quantity: item.quantity,
      unit_price: Math.round(item.price * netFactor),
      currency_id: 'CLP',
      ...(item.productImage?.startsWith('http') ? { picture_url: item.productImage } : {}),
    })).filter((item) => item.unit_price > 0)

    let itemsSum = mpItems.reduce((s, i) => s + i.unit_price * i.quantity, 0)
    if (mpItems.length > 0 && itemsSum !== targetNet) {
      const last = mpItems[mpItems.length - 1]
      const diff = targetNet - itemsSum
      const adjustedPrice = last.unit_price + Math.round(diff / last.quantity)
      if (adjustedPrice > 0 && adjustedPrice * last.quantity === last.unit_price * last.quantity + diff) {
        last.unit_price = adjustedPrice
      } else {
        mpItems.splice(0, mpItems.length, {
          title: 'Productos del pedido',
          quantity: 1,
          unit_price: targetNet,
          currency_id: 'CLP',
        })
      }
    } else if (targetNet > 0 && mpItems.length === 0) {
      mpItems.push({
        title: 'Productos del pedido',
        quantity: 1,
        unit_price: targetNet,
        currency_id: 'CLP',
      })
    }

    for (const a of appointments) {
      const service = a.services as unknown as { name?: string } | null
      mpItems.push({ title: `Cita: ${service?.name ?? 'Servicio'}`.slice(0, 127), quantity: 1, unit_price: Number(a.price), currency_id: 'CLP' })
    }

    if (chargedShipping > 0) {
      mpItems.push({
        title: 'Envío',
        quantity: 1,
        unit_price: chargedShipping,
        currency_id: 'CLP',
      })
    }

    if (mpItems.reduce((sum, item) => sum + item.unit_price * item.quantity, 0) !== total) {
      console.error('checkout preference total did not match persisted order total')
      return NextResponse.json({ error: 'No se pudo calcular el pago de forma segura.' }, { status: 500 })
    }

    try {
      const urls = buildMercadoPagoCheckoutUrls(order.id)
      assertMercadoPagoBackUrls(urls)
      const mpMode = resolveMercadoPagoRuntimeMode()
      const notifyIsHttps = urls.notification.startsWith('https://')
      const useAutoReturn = mercadoPagoAllowsAutoReturn(urls.success, mpMode)

      let sellerAccessToken: string | undefined
      let marketplaceFee: number | undefined

      if (sellerBrandId) {
        const token = await getValidSellerAccessToken(sellerBrandId)
        if (!token) {
          return NextResponse.json(
            {
              error:
                'Esta tienda todavía no conectó su cuenta de Mercado Pago. El vendedor debe conectarla desde su panel antes de poder vender.',
            },
            { status: 409 }
          )
        }
        sellerAccessToken = token
        const rate = Number(process.env.MARKETPLACE_COMMISSION_RATE ?? '0.005')
        marketplaceFee = Math.max(0, Math.round(total * rate))
      }

      const preference = await createPreference({
        items: mpItems,
        payer: {
          name: buyerName,
          email,
        },
        back_urls: {
          success: urls.success,
          failure: urls.failure,
          pending: urls.pending,
        },
        ...(notifyIsHttps ? { notification_url: urls.notification } : {}),
        ...(useAutoReturn ? { auto_return: 'approved' as const } : {}),
        external_reference: order.id,
        metadata: {
          order_id: order.id,
          buyer_email: email,
          coupon_code: body.couponCode || '',
        },
        sellerAccessToken,
        marketplaceFee,
      })

      const { error: prefMetaErr } = await supabaseServer
        .from('orders')
        .update({
          mercadopago_preference_id: preference.id,
          mercadopago_marketplace_fee: marketplaceFee ?? null,
          mercadopago_seller_brand_id: sellerBrandId,
          updated_at: new Date().toISOString(),
        })
        .eq('id', order.id)
      if (prefMetaErr) console.warn('mercadopago_preference_id update failed', prefMetaErr)

      const initPoint = mpInitPoint(preference)
      if (!initPoint) {
        return NextResponse.json(
          { error: 'Mercado Pago no devolvió un enlace de pago.', orderId: order.id },
          { status: 502 }
        )
      }

      return NextResponse.json({
        preferenceId: preference.id,
        initPoint,
        orderId: order.id,
        orderAccessToken,
      })
    } catch (mpErr) {
      console.error('Mercado Pago preference error:', mpErr)
      return NextResponse.json(
        {
          error: 'Error al crear el enlace de pago en Mercado Pago.',
          orderId: order.id,
        },
        { status: 502 }
      )
    }
  } catch (error) {
    console.error('Checkout error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal server error' },
      { status: 500 }
    )
  }
}

export async function GET() {
  return NextResponse.json(
    { error: 'Method not allowed. Use POST to create a checkout.' },
    { status: 405 }
  )
}
