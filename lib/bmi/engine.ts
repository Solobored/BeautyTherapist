/** Motor BMI: funciones puras. Ventana fija de 30 días; excluye pedidos cancelados. */
import type { FinanceOrderRow, ProductCosts } from '@/lib/seller-finance'

export type BmiProduct = { id: string; name: string; nameEs?: string; price: number; stock: number }
export type WebStats = Record<string, { views: number; carts: number; checkouts?: number; purchases?: number }>
export type Recommendation = {
  key: string
  productId?: string
  area: 'Inventario' | 'Ventas' | 'Precios' | 'Conversión' | 'Clientes' | 'Competencia' | 'Mercado' | 'Marketing' | 'Publicidad' | 'Servicios'
  priority: 1 | 2 | 3
  title: string
  evidence: string
  action: string
}

const DAY = 86_400_000
const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`

export function unitsSold(orders: FinanceOrderRow[], from: number, to: number) {
  const units: Record<string, number> = {}
  for (const o of orders) {
    const t = new Date(o.createdAt).getTime()
    if (!Number.isFinite(t) || o.orderStatus === 'cancelled' || o.paymentStatus !== 'completed' || t < from || t >= to) continue
    for (const i of o.items) if (i.productId) units[i.productId] = (units[i.productId] ?? 0) + Number(i.quantity ?? 1)
  }
  return units
}

export function ordersByProduct(orders: FinanceOrderRow[], from: number, to: number) {
  const counts: Record<string, number> = {}
  for (const order of orders) {
    const date = Date.parse(order.createdAt)
    if (!Number.isFinite(date) || order.orderStatus === 'cancelled' || order.paymentStatus !== 'completed' || date < from || date >= to) continue
    for (const productId of new Set(order.items.map((item) => item.productId).filter(Boolean) as string[])) {
      counts[productId] = (counts[productId] ?? 0) + 1
    }
  }
  return counts
}

export function analyze(
  orders: FinanceOrderRow[], products: BmiProduct[], costs: ProductCosts,
  web: WebStats, feeRate: number, now = Date.now(), tax = 0, transport = 0, marketplaceRate = 0.005,
): Recommendation[] {
  const cur = unitsSold(orders, now - 30 * DAY, now + 1)
  const orderCounts = ordersByProduct(orders, now - 30 * DAY, now + 1)
  const prev = unitsSold(orders, now - 60 * DAY, now - 30 * DAY)
  const out: Recommendation[] = []

  for (const p of products) {
    const name = p.nameEs || p.name
    const sold = cur[p.id] ?? 0
    const before = prev[p.id] ?? 0
    const add = (rule: string, r: Omit<Recommendation, 'key' | 'productId'>) =>
      out.push({ key: `${rule}:${p.id}`, productId: p.id, ...r })
    const daysLeft = sold > 0 ? p.stock / (sold / 30) : Infinity

    if (p.stock <= 0) {
      add('out', { area: 'Inventario', priority: sold || before ? 1 : 2, title: `${name} está agotado`,
        evidence: `Stock 0. Vendió ${sold} unidades en 30 días.`, action: 'Repón existencias u oculta el producto.' })
    } else if (daysLeft <= 14) {
      add('low', { area: 'Inventario', priority: 1, title: `${name} se agotará pronto`,
        evidence: `Quedan ${p.stock} unidades, cerca de ${Math.ceil(daysLeft)} días al ritmo actual.`,
        action: `Compra unas ${Math.max(1, sold * 2 - p.stock)} unidades para cubrir 60 días.` })
    } else if (sold === 0 && before === 0 && (web[p.id]?.views ?? 0) >= 30) {
      add('idle', { area: 'Ventas', priority: 2, title: `${name} recibe visitas pero aún no vende`,
        evidence: `${web[p.id].views} visitas medidas y cero pedidos pagados en 60 días; quedan ${p.stock} unidades.`,
        action: 'Revisa primero el costo total, precio, fotos, descripción y despacho. Cambia una cosa a la vez y compara las visitas y carritos de las siguientes dos semanas.' })
    }
    if (before >= 3 && sold <= before * 0.6) {
      add('drop', { area: 'Ventas', priority: 2, title: `Cayeron las ventas de ${name}`,
        evidence: `${sold} unidades en 30 días, frente a ${before} en los 30 anteriores.`,
        action: 'Hipótesis a revisar: precio, disponibilidad o menor visibilidad.' })
    }

    const cost = costs[p.id]
    if (cost == null) {
      add('nocost', { area: 'Precios', priority: 3, title: `Falta el costo de ${name}`,
        evidence: 'Sin costo no se puede calcular la rentabilidad.', action: 'Cárgalo en la sección Costos.' })
    } else if (p.price > 0) {
      const netPrice = p.price / (1 + tax)
      const margin = (netPrice - p.price * (feeRate + marketplaceRate) - cost - transport) / netPrice
      if (margin < 0.2) add('margin', { area: 'Precios', priority: margin <= 0 ? 1 : 2, title: `Margen bajo en ${name}`,
        evidence: `Margen estimado ${Math.round(margin * 100)} % con precio ${clp(p.price)} y costo ${clp(cost)}.`,
        action: `Para un 30 % de margen, el precio mínimo estimado es ${clp((cost + transport) / (0.7 / (1 + tax) - feeRate - marketplaceRate))}. Evita descuentos.` })
    }

    const w = web[p.id]
    // Conversión aproximada: unidades vendidas / visitantes. Las visitas solo cuentan con cookies aceptadas.
    const purchasedOrders = orderCounts[p.id] ?? 0
    if (w && w.views >= 100 && purchasedOrders / w.views < 0.01) {
      add('conv', { area: 'Conversión', priority: 2, title: `${name} se ve mucho y se compra poco`,
        evidence: `${w.views} visitantes, ${w.carts} lo agregaron al carrito, ${purchasedOrders} pedidos pagados en 30 días (${(purchasedOrders / w.views * 100).toFixed(2)} %).`,
        action: 'Hipótesis a probar: precio, fotos, descripción o proceso de compra.' })
    }
  }

  // Productos comprados juntos (90 días)
  const pairs = new Map<string, number>()
  for (const o of orders) {
    if (o.orderStatus === 'cancelled' || o.paymentStatus !== 'completed' || new Date(o.createdAt).getTime() < now - 90 * DAY) continue
    const ids = [...new Set(o.items.map((i) => i.productId).filter(Boolean) as string[])].sort()
    ids.forEach((a, n) => ids.slice(n + 1).forEach((b) => pairs.set(`${a}|${b}`, (pairs.get(`${a}|${b}`) ?? 0) + 1)))
  }
  const label = (id: string) => { const p = products.find((x) => x.id === id); return p && (p.nameEs || p.name) }
  for (const [pair, n] of [...pairs].sort((a, b) => b[1] - a[1]).slice(0, 3)) {
    const [a, b] = pair.split('|')
    if (n >= 2 && label(a) && label(b)) out.push({ key: `pair:${pair}`, area: 'Clientes', priority: 3,
      title: 'Oportunidad de pack', evidence: `${label(a)} y ${label(b)} se compraron juntos ${n} veces en 90 días.`,
      action: 'Ofrécelos como paquete o recomiéndalos juntos.' })
  }
  return out.sort((a, b) => a.priority - b.priority)
}
