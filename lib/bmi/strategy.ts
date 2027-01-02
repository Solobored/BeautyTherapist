/** Segmentos, publicidad y medición de resultados. Reglas puras. */
import type { FinanceOrderRow } from '@/lib/seller-finance'
import type { BmiProduct, Recommendation } from './engine'

const DAY = 86_400_000
export const isPaid = (o: FinanceOrderRow) => o.paymentStatus === 'completed' && o.orderStatus !== 'cancelled'
const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`

export function segments(orders: FinanceOrderRow[], now = Date.now()) {
  const by = new Map<string, { n: number; last: number; spent: number }>()
  for (const o of orders.filter(isPaid)) {
    if (!o.buyerEmail) continue
    const c = by.get(o.buyerEmail) ?? { n: 0, last: 0, spent: 0 }
    c.n++; c.last = Math.max(c.last, Date.parse(o.createdAt)); c.spent += o.items.reduce((s, i) => s + (i.price ?? 0) * (i.quantity ?? 0), 0)
    by.set(o.buyerEmail, c)
  }
  const all = [...by.values()]
  const top = all.map((c) => c.spent).sort((a, b) => b - a)[Math.floor(all.length * 0.2)] ?? Infinity
  const out = { VIP: 0, Recurrentes: 0, Nuevos: 0, 'En riesgo': 0, Inactivos: 0 }
  for (const c of all) {
    const age = (now - c.last) / DAY
    out[age > 90 ? 'Inactivos' : age > 45 ? 'En riesgo' : c.n >= 2 && c.spent >= top ? 'VIP' : c.n >= 2 ? 'Recurrentes' : 'Nuevos']++
  }
  return out
}

export function segmentActions(s: ReturnType<typeof segments>): Recommendation[] {
  const rec = (key: string, title: string, n: number, action: string): Recommendation =>
    ({ key, area: 'Clientes', priority: 2, title, evidence: `${n} clientes en este segmento (últimos 120 días).`, action })
  return [
    ...(s['En riesgo'] >= 3 ? [rec('segment:risk', 'Clientes que dejaron de comprar', s['En riesgo'], 'Publica una oferta de regreso de duración limitada.')] : []),
    ...(s.VIP >= 3 ? [rec('segment:vip', 'Cuida a tus mejores clientes', s.VIP, 'Dales acceso anticipado a lanzamientos o una muestra con su próximo pedido.')] : []),
  ]
}

export type Traffic = { sessions: number; views: number; pages: { path: string; views: number }[]; sources: { source: string; sessions: number; checkouts: number }[] }

/** Elige qué anunciar, dónde y con cuánto. No publica ni gasta: entrega la campaña lista. */
export function adPlan(products: BmiProduct[], margins: Record<string, number>, sold: Record<string, number>, traffic: Traffic, budget: number, site: string): Recommendation[] {
  if (budget <= 0) return []
  const pick = products.filter((p) => p.stock >= 10 && margins[p.id] > 0)
    .sort((a, b) => margins[b.id] * ((sold[b.id] ?? 0) + 1) - margins[a.id] * ((sold[a.id] ?? 0) + 1))[0]
  if (!pick) return []
  const name = pick.nameEs || pick.name
  const rate = (s: Traffic['sources'][number]) => s.checkouts / s.sessions
  const ranked = traffic.sources.filter((s) => s.sessions >= 30 && s.checkouts > 0).sort((a, b) => rate(b) - rate(a))
  const best = ranked[0]
  // Sin datos de checkout no se inventa una división entre plataformas.
  if (!best) return []
  const second = ranked[1]
  const split: [string, number][] = second ? [[best.source, 0.8], [second.source, 0.2]] : [[best.source, 1]]
  const month = new Date().toISOString().slice(0, 7)
  const plan = split.map(([source, share]) => `${source} ${clp(budget * share)}: ${site}/shop/${pick.id}?utm_source=${source}&utm_campaign=bmi-${month}`).join(' | ')
  return [{ key: `ads:${pick.id}:${month}`, area: 'Publicidad', priority: 2, title: `Campaña del mes: ${name}`,
    evidence: `Margen ${clp(margins[pick.id])} por unidad, ${pick.stock} en stock. ${best.source} registra la mayor proporción de llegadas a pago entre fuentes con al menos 30 sesiones.${second ? ` ${second.source} es el segundo canal con señales suficientes.` : ''}`,
    action: `${plan}. Texto: “${name}, disponible ahora a ${clp(pick.price)}”. Revisa compras y margen tras 14 días antes de aumentar presupuesto.` }]
}

export type Metrics = { units: number; views: number; stock: number }
export const REVIEW_DAYS = 14

export function metrics(orders: FinanceOrderRow[], productId: string | null, views: number, stock: number, end = Date.now(), days = REVIEW_DAYS): Metrics {
  const units = orders.filter(isPaid).filter((o) => { const t = Date.parse(o.createdAt); return t <= end && t > end - days * DAY })
    .flatMap((o) => o.items).filter((i) => !productId || i.productId === productId).reduce((s, i) => s + (i.quantity ?? 0), 0)
  return { units, views, stock }
}

/** Compara 14 días antes y después. Es una señal, no prueba causalidad. */
export function verdict(area: string, before: Metrics, after: Metrics): 'worked' | 'not_worked' | 'inconclusive' {
  if (area === 'Inventario' && before.stock === 0) return after.stock > 0 ? 'worked' : 'not_worked'
  const conv = area === 'Conversión' && before.views >= 30 && after.views >= 30
  const a = conv ? before.units / before.views : before.units
  const b = conv ? after.units / after.views : after.units
  if (before.units + after.units < 5) return 'inconclusive'
  return b > a * 1.15 ? 'worked' : b < a * 0.85 ? 'not_worked' : 'inconclusive'
}

/** Baja la prioridad de las reglas que en esta marca fallaron la mayoría de las veces. */
export function learn(recs: Recommendation[], history: { rec_key: string; outcome: string }[]) {
  return recs.map((r) => {
    const past = history.filter((h) => h.rec_key.split(':')[0] === r.key.split(':')[0] && h.outcome !== 'inconclusive')
    const failing = past.length >= 3 && past.filter((h) => h.outcome === 'worked').length / past.length < 0.34
    return failing ? { ...r, priority: 3 as const, evidence: `${r.evidence} Esta regla ha funcionado poco en tu tienda.` } : r
  })
}
