/** Mercado, competencia, clientes, marketing y publicidad. Funciones puras. */
import type { FinanceOrderRow } from '@/lib/seller-finance'
import { unitsSold, type BmiProduct, type Recommendation, type WebStats } from './engine'

export type Kind = 'competitor' | 'trend' | 'campaign'
export type BmiRecord = { id: string; kind: Kind; data: any; source?: string; created_at: string }
export type BmiService = { id: string; name: string; price: number; is_active: boolean }
export type BmiAppointment = { service_id: string; price: number; starts_at: string; status: 'confirmed' | 'done' }

export const FORMATS: Record<Kind, { fields: string[]; numeric: number[]; hint: string }> = {
  competitor: { fields: ['product', 'competitor', 'price'], numeric: [2], hint: 'Tu producto; Competidor; Precio' },
  trend: { fields: ['keyword', 'before', 'now'], numeric: [1, 2], hint: 'Palabra clave; Interés anterior; Interés actual' },
  campaign: { fields: ['channel', 'spend', 'revenue', 'orders'], numeric: [1, 2, 3], hint: 'Canal; Gasto; Ingresos; Pedidos' },
}

export function parseRows(kind: Kind, text: string) {
  const f = FORMATS[kind]
  const rows: Record<string, string | number>[] = []
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const parts = line.split(';').map((x) => x.trim())
    if (parts.length !== f.fields.length || parts.some((x, i) => {
      if (!x || x.length > 120) return true
      if (!f.numeric.includes(i)) return false
      return !/^\d{1,12}$/.test(x) || !Number.isSafeInteger(Number(x))
    })) return null
    rows.push(Object.fromEntries(f.fields.map((k, i) => [k, f.numeric.includes(i) ? Number(parts[i]) : parts[i]])))
  }
  return rows.length && rows.length <= 500 ? rows : null
}

const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`
const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
const nameOf = (p: BmiProduct) => p.nameEs || p.name
/** Último registro por clave (los registros llegan del más nuevo al más antiguo). */
const latest = (rs: BmiRecord[], key: (d: any) => string) => {
  const m = new Map<string, BmiRecord>()
  for (const r of rs) if (!m.has(key(r.data))) m.set(key(r.data), r)
  return [...m.values()]
}

export function customerStats(orders: FinanceOrderRow[], now = Date.now()) {
  const by = new Map<string, { n: number; total: number; last: number }>()
  for (const o of orders) {
    const email = o.buyerEmail?.trim().toLowerCase()
    if (!email || o.orderStatus === 'cancelled' || o.paymentStatus !== 'completed') continue
    const c = by.get(email) ?? { n: 0, total: 0, last: 0 }
    c.n++; c.total += o.total; c.last = Math.max(c.last, Date.parse(o.createdAt))
    by.set(email, c)
  }
  const all = [...by.values()]
  const n = all.reduce((s, c) => s + c.n, 0)
  return {
    nuevos: all.filter((c) => c.n === 1).length,
    recurrentes: all.filter((c) => c.n > 1).length,
    perdidos: all.filter((c) => c.n > 1 && now - c.last > 90 * 86_400_000).length,
    ticket: n ? all.reduce((s, c) => s + c.total, 0) / n : 0,
  }
}

export function analyzeServices(services: BmiService[], appointments: BmiAppointment[], now = Date.now()): Recommendation[] {
  const DAY = 86_400_000
  const out: Recommendation[] = []
  for (const service of services) {
    if (!service.is_active) continue
    const dates = appointments
      .filter((a) => a.service_id === service.id)
      .map((a) => Date.parse(a.starts_at))
      .filter(Number.isFinite)
    const current = dates.filter((d) => d >= now - 30 * DAY && d <= now).length
    const previous = dates.filter((d) => d >= now - 60 * DAY && d < now - 30 * DAY).length
    if (current === 0 && previous === 0) {
      out.push({ key: `service-idle:${service.id}`, area: 'Servicios', priority: 3,
        title: `${service.name} no tiene citas recientes`,
        evidence: 'No registra citas confirmadas en los últimos 60 días.',
        action: 'Revisa su visibilidad, descripción, precio y disponibilidad de horarios.' })
    } else if (previous >= 3 && current <= previous * 0.6) {
      out.push({ key: `service-drop:${service.id}`, area: 'Servicios', priority: 2,
        title: `Bajaron las citas de ${service.name}`,
        evidence: `${current} citas confirmadas en 30 días frente a ${previous} en los 30 anteriores.`,
        action: 'Hipótesis a revisar: horarios disponibles, precio o menor visibilidad.' })
    }
  }
  return out
}

export function campaignStats(records: BmiRecord[], budget: number, now = Date.now()) {
  const by = new Map<string, { spend: number; revenue: number; orders: number }>()
  for (const record of records) {
    const { kind, data: d } = record
    const date = Date.parse(record.created_at)
    if (kind !== 'campaign' || !Number.isFinite(date) || date < now - 90 * 86_400_000 || date > now) continue
    const c = by.get(d.channel) ?? { spend: 0, revenue: 0, orders: 0 }
    c.spend += d.spend; c.revenue += d.revenue; c.orders += d.orders
    by.set(d.channel, c)
  }
  const rows = [...by].map(([channel, c]) => ({ channel, ...c, roas: c.spend ? c.revenue / c.spend : 0, cpa: c.orders ? c.spend / c.orders : null }))
  // Reparto proporcional al ROAS, con 10 % reservado para probar.
  const sum = rows.reduce((s, r) => s + r.roas, 0)
  return rows.map((r) => ({ ...r, budget: sum ? Math.round(budget * 0.9 * r.roas / sum) : 0 }))
}

export function analyzeExternal(
  orders: FinanceOrderRow[], products: BmiProduct[], web: WebStats, records: BmiRecord[], now = Date.now(),
): Recommendation[] {
  const out: Recommendation[] = []
  const sold = unitsSold(orders, now - 30 * 86_400_000, now + 1)
  const of = (k: Kind) => records.filter((r) => r.kind === k)
  const stale = (r: BmiRecord) => (now - Date.parse(r.created_at) > 30 * 86_400_000 ? ' Dato con más de 30 días.' : '')

  const comp = latest(of('competitor'), (d) => `${norm(d.product)}|${norm(d.competitor)}`)
  const compHistory = new Map<string, BmiRecord[]>()
  for (const r of of('competitor')) {
    const key = `${norm(r.data.product)}|${norm(r.data.competitor)}`
    const rows = compHistory.get(key) ?? []
    if (rows.length < 2) rows.push(r)
    compHistory.set(key, rows)
  }
  for (const rows of compHistory.values()) {
    const [current, previous] = rows
    if (!previous || previous.data.price <= 0 || current.data.price <= 0) continue
    const change = current.data.price / previous.data.price - 1
    if (Math.abs(change) < 0.1) continue
    const product = products.find((p) => [norm(p.name), norm(p.nameEs ?? '')].includes(norm(current.data.product)))
    out.push({ key: `comp-change:${norm(current.data.product).slice(0, 60)}:${norm(current.data.competitor).slice(0, 40)}:${Math.round(current.data.price)}`,
      ...(product ? { productId: product.id } : {}), area: 'Competencia', priority: 2,
      title: `${current.data.competitor} ${change > 0 ? 'subió' : 'bajó'} el precio de ${current.data.product}`,
      evidence: `Cambió de ${clp(previous.data.price)} a ${clp(current.data.price)} (${Math.round(change * 100)} %).`,
      action: 'Revisa el precio y la oferta actual antes de ajustar tu estrategia.' })
  }
  for (const p of products) {
    const mine = comp.filter((r) => [norm(p.name), norm(p.nameEs ?? '')].includes(norm(r.data.product)))
    if (!mine.length) continue
    const avg = mine.reduce((s, r) => s + r.data.price, 0) / mine.length
    const diff = p.price / avg - 1
    if (Math.abs(diff) > 0.1) out.push({ key: `comp:${p.id}`, productId: p.id, area: 'Competencia', priority: 2,
      title: `${nameOf(p)} está ${diff > 0 ? 'más caro' : 'más barato'} que la competencia`,
      evidence: `Tu precio ${clp(p.price)}, promedio de ${mine.length} competidor(es) ${clp(avg)}.${mine.map(stale).find(Boolean) ?? ''}`,
      action: diff > 0 ? 'Revisa el precio o destaca qué te diferencia.' : 'Hay espacio para subir el precio de forma gradual.' })
  }
  const catalog = products.map((p) => norm(`${p.name} ${p.nameEs ?? ''}`))
  for (const r of latest(comp, (d) => norm(d.product))) {
    if (!catalog.some((c) => c.includes(norm(r.data.product)))) out.push({ key: `gap:${norm(r.data.product).slice(0, 80)}`, area: 'Competencia', priority: 3,
      title: `No vendes ${r.data.product}`, evidence: `Registrado en ${r.data.competitor} a ${clp(r.data.price)}.`, action: 'Evalúa incorporarlo al catálogo.' })
  }

  for (const r of latest(of('trend'), (d) => norm(d.keyword))) {
    const { keyword, before, now: current } = r.data
    if (before <= 0 || current / before < 1.2) continue
    const match = products.filter((p) => norm(`${p.name} ${p.nameEs ?? ''}`).includes(norm(keyword)))
    out.push({ key: `trend:${norm(keyword).slice(0, 80)}`, area: 'Mercado', priority: 2, title: `Crece el interés por «${keyword}»`,
      evidence: `Subió ${Math.round((current / before - 1) * 100)} % según tu registro. Es una sola observación.${stale(r)}`,
      action: match.length ? `Publica un video o artículo con ${match.slice(0, 3).map(nameOf).join(', ')}.` : 'No tienes productos relacionados: evalúa sumarlos.' })
  }

  for (const p of products) {
    const views = web[p.id]?.views ?? 0
    if (p.stock > 0 && (sold[p.id] ?? 0) >= 3 && views < 30) out.push({ key: `promo:${p.id}`, productId: p.id, area: 'Marketing', priority: 3,
      title: `Dale visibilidad a ${nameOf(p)}`, evidence: `Vende (${sold[p.id]} en 30 días) con solo ${views} visitantes medidos.`,
      action: 'Idea: video corto de rutina de uso y destacarlo en tu tienda.' })
  }
  const m = new Date(now).getMonth()
  const season = [11, 0, 1].includes(m) ? 'verano: protección solar e hidratación ligera' : [2, 3, 4].includes(m) ? 'otoño: reparación e hidratación'
    : [5, 6, 7].includes(m) ? 'invierno: cuidado de piel seca y labios' : 'primavera: renovación y protección solar'
  out.push({ key: `season:${new Date(now).getFullYear()}-${Math.floor(((m + 1) % 12) / 3)}`, area: 'Marketing', priority: 3,
    title: 'Campaña de temporada', evidence: `En Chile es ${season.split(':')[0]}.`, action: `Prepara contenido sobre ${season.split(': ')[1]}.` })

  for (const c of campaignStats(records, 0)) {
    if (c.spend > 0 && c.roas < 1) out.push({ key: `ads:${norm(c.channel).slice(0, 80)}`, area: 'Publicidad', priority: 1,
      title: `${c.channel} no recupera lo invertido`, evidence: `Gasto ${clp(c.spend)}, ingresos ${clp(c.revenue)}.`, action: 'Pausa o reduce y prueba otro anuncio.' })
  }
  const lost = customerStats(orders, now).perdidos
  if (lost) out.push({ key: `lost:${new Date(now).getMonth()}`, area: 'Clientes', priority: 2, title: 'Clientes recurrentes que no vuelven',
    evidence: `${lost} no compran hace más de 90 días.`, action: 'Envíales un cupón de regreso.' })
  return out
}
