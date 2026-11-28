import crypto from 'node:crypto'
import { supabaseServer } from '@/lib/supabase-server'

export function createOrderAccessToken() {
  const token = crypto.randomBytes(32).toString('hex')
  return {
    token,
    tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
  }
}

export async function verifyOrderAccess(orderId: string, token: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId)) {
    return false
  }
  if (!/^[0-9a-f]{64}$/i.test(token)) {
    return false
  }

  const { data, error } = await supabaseServer
    .from('orders')
    .select('buyer_access_token_hash')
    .eq('id', orderId)
    .maybeSingle()

  if (error) {
    throw new Error(`Could not verify order access: ${error.message}`)
  }

  const storedHash = data?.buyer_access_token_hash
  if (typeof storedHash !== 'string' || !/^[0-9a-f]{64}$/i.test(storedHash)) {
    return false
  }

  const expected = Buffer.from(storedHash, 'hex')
  const received = crypto.createHash('sha256').update(token).digest()
  return crypto.timingSafeEqual(expected, received)
}
