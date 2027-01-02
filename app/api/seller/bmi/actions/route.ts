import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer as db } from '@/lib/supabase-server'
import { getSellerSessionFromRequest } from '@/lib/seller-session-server'
import { loadOrders, runBrand } from '@/lib/bmi/autopilot'
import { readPage, scanSite } from '@/lib/bmi/public-data'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status })

export async function GET(request: NextRequest) {
  const s = await getSellerSessionFromRequest(request)
  if (!s) return fail('Sesión no válida.', 401)
  try {
    // Sin descarga externa: solo recalcula con los datos guardados.
    const run = await runBrand(s.brandId, await loadOrders())
    const [actions, log] = await Promise.all([
      db.from('bmi_actions').select('*').eq('brand_id', s.brandId).order('priority').throwOnError(),
      db.from('bmi_log').select('*').eq('brand_id', s.brandId).order('created_at', { ascending: false }).limit(300).throwOnError(),
    ])
    const { snapshot: _, ...data } = run
    return NextResponse.json({ ...data, actions: actions.data, log: log.data })
  } catch (e) {
    console.error('bmi actions', e)
    return fail('No se pudo cargar. ¿Aplicaste la migración?', 500)
  }
}

export async function POST(request: NextRequest) {
  const s = await getSellerSessionFromRequest(request)
  if (!s) return fail('Sesión no válida.', 401)
  const raw = await request.text()
  if (Buffer.byteLength(raw, 'utf8') > 8192) return fail('Solicitud demasiado grande.', 413)
  const b = (() => { try { return JSON.parse(raw) } catch { return null } })()
  if (!b || typeof b !== 'object' || Array.isArray(b)) return fail('Solicitud no válida.')
  const brand = s.brandId
  try {
    if (b?.op === 'run') {
      await runBrand(brand, await loadOrders(), Date.now() + 25_000)
      return NextResponse.json({ ok: true, message: 'Consulta de señales terminada. Revisa qué fuentes entregaron datos.' })
    }
    else if (b?.op === 'seen') await db.from('bmi_actions').update({ seen: true }).eq('brand_id', brand).throwOnError()
    else if (b?.op === 'vars') {
      const tax = Number(b.tax) / 100, transport = Math.round(Number(b.transport))
      const feeRate = Number(b.fee) / 100
      const budget = String(b.budget).trim() === '' ? null : Math.round(Number(b.budget))
      if (!(tax >= 0 && tax < 1 && transport >= 0 && feeRate >= 0 && feeRate < 20 / 100 && (budget === null || budget >= 0))) return fail('Valores no válidos.')
      await db.from('bmi_settings').upsert({ brand_id: brand, tax_rate: tax, transport_unit: transport, payment_fee_rate: feeRate, ad_budget: budget }).throwOnError()
    } else if (b?.op === 'done') {
      const { data: a } = await db.from('bmi_actions').select('product_id').eq('brand_id', brand).eq('rec_key', b.key).eq('status', 'accepted').is('done_at', null).maybeSingle()
      if (!a) return fail('Acción no disponible.', 404)
      const baseline = (await runBrand(brand, await loadOrders())).snapshot(a.product_id)
      await db.from('bmi_actions').update({ baseline, done_at: new Date().toISOString() }).eq('brand_id', brand).eq('rec_key', b.key).throwOnError()
      await db.from('bmi_log').insert({ brand_id: brand, rec_key: b.key, event: 'done' }).throwOnError()
    }
    else if (b?.op === 'site' || b?.op === 'unsite') {
      let url: URL
      try { url = new URL(/^https?:/.test(b.url) ? b.url : `https://${b.url}`) } catch { return fail('Enlace no válido.') }
      const host = url.hostname.toLowerCase()
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) return fail('Enlace no válido.')
      const current = await db.from('bmi_settings').select('competitor_sites').eq('brand_id', brand).maybeSingle().throwOnError()
      const others: string[] = (current.data?.competitor_sites ?? []).filter((x: string) => x !== host)
      if (b.op === 'site' && others.length >= 5) return fail('Máximo 5 tiendas. Quita una primero.')
      await db.from('bmi_settings').upsert({ brand_id: brand, competitor_sites: b.op === 'site' ? [...others, host] : others }).throwOnError()
      if (b.op === 'unsite') return NextResponse.json({ ok: true })
      const rows = await db.from('products').select('name_es, name_en').eq('brand_id', brand).throwOnError()
      const names = rows.data!.map((p) => p.name_es || p.name_en)
      const direct = url.pathname.length > 1 ? await readPage(url.href, names) : []
      const scanned = await scanSite(host, names, Date.now() + 40_000).catch(() => null)
      const found = [...direct, ...(scanned ?? []).filter((f) => !direct.some((d) => d.product === f.product))]
      if (found.length) await db.from('bmi_records').insert(found.map((data) => ({ brand_id: brand, kind: 'competitor', source: host.slice(0, 80), data }))).throwOnError()
      return NextResponse.json({ ok: true, message: found.length ? `${found.length} precios encontrados en ${host}.`
        : scanned ? `${host} quedó guardada, pero no encontré productos iguales a los tuyos.` : `No pude leer ${host}. Prueba con el enlace de un producto.` })
    } else if (b?.op === 'decide' && ['accepted', 'rejected', 'postponed'].includes(b.status)) {
      const { data: a } = await db.from('bmi_actions').select('product_id, status').eq('brand_id', brand).eq('rec_key', b.key).maybeSingle()
      if (!a || !['new', 'postponed'].includes(a.status)) return fail('Acción no disponible.', 404)
      await db.from('bmi_actions').update({ status: b.status, review_at: new Date(Date.now() + 7 * 86_400_000).toISOString(), seen: true })
        .eq('brand_id', brand).eq('rec_key', b.key).throwOnError()
      await db.from('bmi_log').insert({ brand_id: brand, rec_key: b.key, event: b.status }).throwOnError()
    } else return fail('Operación no válida.')
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('bmi actions', e)
    return fail('No se pudo completar.', 500)
  }
}
