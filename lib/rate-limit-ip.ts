import crypto from 'node:crypto'
import { supabaseServer } from '@/lib/supabase-server'

export async function checkDistributedRateLimit(
  key: string,
  max: number,
  windowMs: number,
): Promise<{ ok: true } | { ok: false; retryAfterSeconds: number }> {
  if (!key || !Number.isInteger(max) || max < 1 || !Number.isFinite(windowMs) || windowMs < 1000) {
    throw new Error('Invalid rate limit configuration')
  }

  const bucketKey = crypto.createHash('sha256').update(key).digest('hex')
  const { data, error } = await supabaseServer.rpc('consume_rate_limit_bucket', {
    p_key: bucketKey,
    p_limit: max,
    p_window_seconds: Math.ceil(windowMs / 1000),
  })

  if (error) {
    throw new Error(`Rate limit service unavailable: ${error.message}`)
  }

  const row = Array.isArray(data) ? data[0] : data
  if (!row || typeof row.allowed !== 'boolean') {
    throw new Error('Rate limit service returned an invalid response')
  }

  return row.allowed
    ? { ok: true }
    : { ok: false, retryAfterSeconds: Math.max(1, Number(row.retry_after_seconds) || 1) }
}

export function clientIp(request: { headers: Headers }): string {
  const trustedVercelIp = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim()
  const realIp = request.headers.get('x-real-ip')?.trim()
  const forwardedIp = request.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim()
  const ip = trustedVercelIp || realIp || forwardedIp
  return ip && ip.length <= 128 ? ip : 'unknown'
}
