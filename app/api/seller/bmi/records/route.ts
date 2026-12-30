import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabase-server'
import { getSellerSessionFromRequest } from '@/lib/seller-session-server'
import { parseRows, type Kind } from '@/lib/bmi/modules'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
const fail = (error: string, status: number) => NextResponse.json({ error }, { status })

export async function GET(request: NextRequest) {
  const s = await getSellerSessionFromRequest(request)
  if (!s) return fail('Sesión de vendedor no válida.', 401)
  const { data, error } = await supabaseServer.from('bmi_records').select('id, kind, data, source, created_at')
    .eq('brand_id', s.brandId).order('created_at', { ascending: false }).limit(1000)
  if (error) {
    console.error('seller BMI records load failed', error)
    return fail('No se pudieron cargar los registros.', 500)
  }
  return NextResponse.json({ records: data ?? [] })
}

export async function POST(request: NextRequest) {
  const s = await getSellerSessionFromRequest(request)
  if (!s) return fail('Sesión de vendedor no válida.', 401)
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object') return fail('Datos no válidos.', 400)
  const { kind, text, source: rawSource } = body as Record<string, unknown>
  const source = typeof rawSource === 'string' && rawSource.trim() ? rawSource.trim().slice(0, 80) : 'Importación manual'
  if (!['competitor', 'trend', 'campaign'].includes(String(kind)) || typeof text !== 'string' || text.length > 20000) return fail('Datos no válidos.', 400)
  const rows = parseRows(kind as Kind, text)
  if (!rows) return fail('Un registro por línea, campos separados por punto y coma, números sin puntos.', 400)
  const recordKind = kind as Kind
  const { error } = await supabaseServer.from('bmi_records').insert(rows.map((data) => ({ brand_id: s.brandId, kind: recordKind, data, source })))
  if (error) {
    console.error('seller BMI records save failed', error)
    return fail('No se pudieron guardar los registros.', 500)
  }
  return NextResponse.json({ ok: true, count: rows.length })
}

export async function DELETE(request: NextRequest) {
  const s = await getSellerSessionFromRequest(request)
  if (!s) return fail('Sesión de vendedor no válida.', 401)
  const id = request.nextUrl.searchParams.get('id') ?? ''
  const { error } = await supabaseServer.from('bmi_records').delete().eq('id', id).eq('brand_id', s.brandId)
  if (error) {
    console.error('seller BMI record delete failed', error)
    return fail('No se pudo borrar el registro.', 500)
  }
  return NextResponse.json({ ok: true })
}
