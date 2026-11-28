/** @jest-environment node */

jest.mock('@/lib/supabase-server', () => ({
  supabaseServer: {
    from: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    single: jest.fn(),
    insert: jest.fn().mockReturnThis(),
    update: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn(),
    is: jest.fn().mockReturnThis(),
    in: jest.fn().mockReturnThis(),
  },
}))

jest.mock('@/lib/rate-limit-ip', () => ({
  checkDistributedRateLimit: jest.fn().mockResolvedValue({ ok: true }),
  clientIp: jest.fn().mockReturnValue('127.0.0.1'),
}))

jest.mock('@/lib/shipping-checkout-server', () => ({
  resolveServerShippingClp: jest.fn().mockResolvedValue({ ok: true, clp: 0 }),
}))

jest.mock('@/lib/mp-public-url', () => ({
  assertMercadoPagoBackUrls: jest.fn(),
  buildMercadoPagoCheckoutUrls: jest.fn((orderId: string) => ({
    success: `https://beautyandtherapy.com/order-confirmation?order=${orderId}`,
    failure: `https://beautyandtherapy.com/checkout?order=${orderId}&status=failure`,
    pending: `https://beautyandtherapy.com/checkout?order=${orderId}&status=pending`,
    notification: 'https://beautyandtherapy.com/api/webhooks/mercadopago',
  })),
  mercadoPagoAllowsAutoReturn: jest.fn().mockReturnValue(true),
  resolveMercadoPagoRuntimeMode: jest.fn().mockReturnValue('production'),
}))

jest.mock('@/lib/mercadopago', () => ({
  createPreference: jest.fn(),
}))

jest.mock('@/lib/mercadopago-oauth', () => ({
  getValidSellerAccessToken: jest.fn(),
}))

describe('checkout split payments behaviour', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    process.env.MERCADOPAGO_ACCESS_TOKEN = 'test-access-token'
    process.env.MARKETPLACE_COMMISSION_RATE = '0.005'
  })

  it('blocks mixed-brand carts before creating a preference', async () => {
    const { POST } = require('@/app/api/checkout/route')
    const { supabaseServer } = require('@/lib/supabase-server')
    const { createPreference } = require('@/lib/mercadopago')
    const { getValidSellerAccessToken } = require('@/lib/mercadopago-oauth')

    const supabaseMock = supabaseServer
    const formChain = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      single: jest.fn().mockResolvedValue({ data: { stock: 10 }, error: null }),
      in: jest.fn().mockResolvedValue({
        data: [
          { id: '11111111-1111-4111-8111-111111111111', brand_id: 'brand-1', name_es: 'Producto 1', price: 1000, stock: 10, status: 'active' },
          { id: '22222222-2222-4222-8222-222222222222', brand_id: 'brand-2', name_es: 'Producto 2', price: 1000, stock: 10, status: 'active' },
        ],
        error: null,
      }),
      insert: jest.fn().mockReturnThis(),
      update: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
      is: jest.fn().mockReturnThis(),
    }
    supabaseMock.from.mockImplementation(() => formChain)

    const response = await POST({
      json: async () => ({
        items: [
          { productId: '11111111-1111-4111-8111-111111111111', quantity: 1 },
          { productId: '22222222-2222-4222-8222-222222222222', quantity: 1 },
        ],
        buyerEmail: 'buyer@test.com',
        buyerName: 'Buyer',
        buyerPhone: '123',
        shippingAddress: { street: 'x', city: 'y', state: 'z', zip: '0000', country: 'USA' },
        shippingKind: 'international',
      }),
      headers: new Headers(),
    })

    expect(response.status).toBe(400)
    expect(createPreference).not.toHaveBeenCalled()
    expect(getValidSellerAccessToken).not.toHaveBeenCalled()
  })

  it('rejects Chilean shipping regions that do not match the delivery commune', async () => {
    const { POST } = require('@/app/api/checkout/route')
    const { resolveServerShippingClp } = require('@/lib/shipping-checkout-server')
    const { createPreference } = require('@/lib/mercadopago')

    const response = await POST({
      headers: new Headers(),
      json: async () => ({
        items: [{ productId: '11111111-1111-4111-8111-111111111111', quantity: 1 }],
        buyerEmail: 'buyer@test.com',
        buyerName: 'Buyer',
        buyerPhone: '123',
        shippingAddress: {
          street: 'Calle',
          city: 'Concepción',
          state: 'RM',
          zip: '0000',
          country: 'Chile',
        },
        shippingKind: 'international',
        chileRegionCode: 'rm',
        chileDeliveryChannel: 'domicilio',
      }),
    })

    expect(response.status).toBe(400)
    expect(resolveServerShippingClp).not.toHaveBeenCalled()
    expect(createPreference).not.toHaveBeenCalled()
  })

  it('uses database prices and server shipping instead of client-supplied values', async () => {
    const { POST } = require('@/app/api/checkout/route')
    const { supabaseServer } = require('@/lib/supabase-server')
    const { createPreference } = require('@/lib/mercadopago')
    const { getValidSellerAccessToken } = require('@/lib/mercadopago-oauth')
    const { resolveServerShippingClp } = require('@/lib/shipping-checkout-server')
    const productId = '11111111-1111-4111-8111-111111111111'
    const orderId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const insertedOrder: Record<string, unknown> = {}

    resolveServerShippingClp.mockResolvedValueOnce({
      ok: true,
      clp: 25000,
      mode: 'international_flat',
    })

    supabaseServer.from.mockImplementation((table: string) => {
      if (table === 'products') {
        return {
          select: jest.fn().mockReturnThis(),
          in: jest.fn().mockResolvedValue({
            data: [{
              id: productId,
              brand_id: 'brand-1',
              name_es: 'Nombre real',
              name_en: 'Real name',
              price: 1200,
              stock: 5,
              status: 'active',
            }],
            error: null,
          }),
        }
      }

      if (table === 'product_images') {
        return {
          select: jest.fn().mockReturnThis(),
          in: jest.fn().mockResolvedValue({
            data: [{ product_id: productId, url: 'https://beautyandtherapy.com/product.jpg', is_primary: true, position: 0 }],
            error: null,
          }),
        }
      }

      return {
        insert: jest.fn((value: Record<string, unknown>) => {
          Object.assign(insertedOrder, value)
          return {
            select: jest.fn().mockReturnThis(),
            single: jest.fn().mockResolvedValue({ data: { id: orderId }, error: null }),
          }
        }),
        update: jest.fn().mockReturnThis(),
        eq: jest.fn().mockResolvedValue({ error: null }),
      }
    })

    getValidSellerAccessToken.mockResolvedValue('seller-token')
    createPreference.mockResolvedValue({
      id: 'pref_test',
      init_point: 'https://mercadopago.test/pay',
    })

    const response = await POST({
      headers: new Headers(),
      json: async () => ({
        items: [{
          productId,
          productName: 'Producto manipulado',
          productImage: 'https://attacker.invalid/image.jpg',
          quantity: 1,
          price: 1,
        }],
        buyerEmail: 'buyer@test.com',
        buyerName: 'Buyer',
        buyerPhone: '123',
        shippingAddress: { street: 'Calle', city: 'Santiago', state: 'RM', zip: '0000', country: 'USA' },
        shippingKind: 'national',
        subtotal: 1,
        shippingCost: 1,
        discount: 0,
        total: 1,
      }),
    })

    expect(response.status).toBe(200)
    expect(insertedOrder).toMatchObject({
      subtotal: 1200,
      shipping_cost: 25000,
      discount: 0,
      total: 26200,
      items: [{
        product_id: productId,
        product_name: 'Nombre real',
        product_image: 'https://beautyandtherapy.com/product.jpg',
        price: 1200,
        quantity: 1,
      }],
    })
    expect(insertedOrder).not.toHaveProperty('user_id', 'buyer-123')
    expect(createPreference).toHaveBeenCalledWith(expect.objectContaining({
      items: expect.arrayContaining([
        expect.objectContaining({ title: 'Nombre real', unit_price: 1200 }),
        expect.objectContaining({ title: 'Envío', unit_price: 25000 }),
      ]),
    }))
    expect(resolveServerShippingClp).toHaveBeenCalledWith(expect.objectContaining({
      shippingKind: 'international',
      shippingAddress: { country: 'USA' },
    }))
    expect(await response.json()).toMatchObject({
      initPoint: 'https://mercadopago.test/pay',
      orderId,
      orderAccessToken: expect.any(String),
    })
  })
})
