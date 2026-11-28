/** @jest-environment node */

jest.mock('@/lib/supabase-server', () => ({
  supabaseServer: { from: jest.fn() },
}))

jest.mock('@/lib/rate-limit-ip', () => ({
  checkDistributedRateLimit: jest.fn().mockResolvedValue({ ok: true }),
  clientIp: jest.fn().mockReturnValue('127.0.0.1'),
}))

function makeRequest(body: unknown) {
  return {
    headers: new Headers(),
    json: async () => body,
  }
}

describe('data rights requests', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('stores a normalized valid request through the service client', async () => {
    const { POST } = require('@/app/api/data-rights/route')
    const { supabaseServer } = require('@/lib/supabase-server')
    const insert = jest.fn().mockResolvedValue({ error: null })
    supabaseServer.from.mockReturnValue({ insert })

    const response = await POST(makeRequest({
      fullName: '  Ana Clienta ',
      email: '  ANA@example.com ',
      rightType: 'acceso',
      details: '  Quiero conocer mis datos.  ',
    }))

    expect(response.status).toBe(200)
    expect(supabaseServer.from).toHaveBeenCalledWith('data_rights_requests')
    expect(insert).toHaveBeenCalledWith({
      full_name: 'Ana Clienta',
      email: 'ana@example.com',
      right_type: 'acceso',
      details: 'Quiero conocer mis datos.',
    })
  })

  it.each([null, [], 'not-an-object'])('rejects non-object JSON payloads (%p)', async (body) => {
    const { POST } = require('@/app/api/data-rights/route')
    const { supabaseServer } = require('@/lib/supabase-server')

    const response = await POST(makeRequest(body))

    expect(response.status).toBe(400)
    expect(supabaseServer.from).not.toHaveBeenCalled()
  })
})
