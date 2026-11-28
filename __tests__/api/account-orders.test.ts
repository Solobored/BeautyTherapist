/** @jest-environment node */

jest.mock('@/lib/supabase-server', () => ({
  supabaseServer: { from: jest.fn() },
}))

jest.mock('@/lib/rate-limit-ip', () => ({
  checkDistributedRateLimit: jest.fn().mockResolvedValue({ ok: true }),
  clientIp: jest.fn().mockReturnValue('127.0.0.1'),
}))

describe('account orders access', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('does not allow retrieving orders by email', async () => {
    const { GET, POST } = require('@/app/api/account/orders/route')
    const { supabaseServer } = require('@/lib/supabase-server')

    const getResponse = await GET()
    const postResponse = await POST({
      headers: new Headers(),
      json: async () => ({ email: 'buyer@example.com' }),
    })

    expect(getResponse.status).toBe(405)
    expect(postResponse.status).toBe(400)
    expect(supabaseServer.from).not.toHaveBeenCalled()
  })

  it('returns no order when the bearer token does not match the stored hash', async () => {
    const { POST } = require('@/app/api/account/orders/route')
    const { supabaseServer } = require('@/lib/supabase-server')
    const orderId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const query = {
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockReturnThis(),
      order: jest.fn().mockResolvedValue({
        data: [{
          id: orderId,
          buyer_access_token_hash: 'f'.repeat(64),
          buyer_name: 'Private Buyer',
          buyer_phone: '555-0100',
          shipping_address: { street: 'Private address' },
          items: [],
          total: 10,
          payment_status: 'completed',
          order_status: 'processing',
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        }],
        error: null,
      }),
    }
    supabaseServer.from.mockReturnValue(query)

    const response = await POST({
      headers: new Headers(),
      json: async () => ({ tokens: [{ orderId, token: '0'.repeat(64) }] }),
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ orders: [] })
  })
})
