/** @jest-environment node */

import crypto from 'node:crypto'
import { NextRequest } from 'next/server'

jest.mock('@/lib/mercadopago-oauth', () => ({
  exchangeCodeForToken: jest.fn(),
  saveSellerAccount: jest.fn(),
}))

describe('Mercado Pago OAuth callback state', () => {
  const secret = 'test-client-secret'

  beforeEach(() => {
    jest.clearAllMocks()
    process.env.MERCADOPAGO_MARKETPLACE_CLIENT_SECRET = secret
  })

  it('rejects state that does not match the initiating browser cookie', async () => {
    const { GET } = require('@/app/api/seller/mercadopago/connect/callback/route')
    const nonce = 'a'.repeat(32)
    const issuedAt = Date.now()
    const signature = crypto
      .createHmac('sha256', secret)
      .update(`brand-1:${nonce}:${issuedAt}`)
      .digest('hex')
    const state = Buffer.from(JSON.stringify({
      brandId: 'brand-1',
      nonce,
      issuedAt,
      signature,
    })).toString('base64url')
    const request = new NextRequest(
      `https://beautyandtherapy.com/api/seller/mercadopago/connect/callback?code=auth-code&state=${state}`,
    )
    const { exchangeCodeForToken } = require('@/lib/mercadopago-oauth')

    const response = await GET(request)

    expect(response.headers.get('location')).toContain('mp_connect_msg=invalid_state')
    expect(response.cookies.get('mp_oauth_state')?.value).toBe('')
    expect(exchangeCodeForToken).not.toHaveBeenCalled()
  })

  it('exchanges a fresh state signed for the initiating browser', async () => {
    const { GET } = require('@/app/api/seller/mercadopago/connect/callback/route')
    const nonce = 'b'.repeat(32)
    const issuedAt = Date.now()
    const signature = crypto
      .createHmac('sha256', secret)
      .update(`brand-2:${nonce}:${issuedAt}`)
      .digest('hex')
    const state = Buffer.from(JSON.stringify({
      brandId: 'brand-2',
      nonce,
      issuedAt,
      signature,
    })).toString('base64url')
    const request = new NextRequest(
      `https://beautyandtherapy.com/api/seller/mercadopago/connect/callback?code=auth-code&state=${state}`,
      { headers: { cookie: `mp_oauth_state=${nonce}` } },
    )
    const token = {
      access_token: 'access',
      public_key: 'public',
      refresh_token: 'refresh',
      live_mode: true,
      user_id: 123,
      token_type: 'bearer',
      expires_in: 3600,
      scope: 'read write',
    }
    const { exchangeCodeForToken, saveSellerAccount } = require('@/lib/mercadopago-oauth')
    exchangeCodeForToken.mockResolvedValue(token)

    const response = await GET(request)

    expect(response.headers.get('location')).toContain('mp_connect=ok')
    expect(response.cookies.get('mp_oauth_state')?.value).toBe('')
    expect(saveSellerAccount).toHaveBeenCalledWith('brand-2', token)
  })
})
