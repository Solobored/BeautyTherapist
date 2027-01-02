import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer as db } from '@/lib/supabase-server'
import { loadOrders, runBrand } from '@/lib/bmi/autopilot'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Análisis diario de todas las marcas. */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const deadline = Date.now() + 35_000
  const { data: brands, error } = await db.from('brands').select('id').eq('is_active', true)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const orders = await loadOrders()
  const shift = Math.floor(Date.now() / 86_400_000) % (brands.length || 1)
  const failed: string[] = []
  for (const b of [...brands.slice(shift), ...brands.slice(0, shift)]) {
    try { await runBrand(b.id, orders, deadline) } catch (e) { console.error('bmi autopilot', b.id, e); failed.push(b.id) }
  }
  return NextResponse.json({ ok: !failed.length, brands: brands.length, failed })
}
