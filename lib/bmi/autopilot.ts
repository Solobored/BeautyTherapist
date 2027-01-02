/** Ejecuta el BMI de una marca sin que nadie abra el panel. */
import { supabaseServer as db } from '@/lib/supabase-server'
import type { FinanceOrderRow, ProductCosts } from '@/lib/seller-finance'
import { analyze, type BmiProduct, type Recommendation, type WebStats } from './engine'
import { analyzeExternal, analyzeServices } from './modules'
import { scanSite, marketSignals } from './public-data'
import { adPlan, learn, metrics, segmentActions, segments, verdict, type Traffic } from './strategy'
import { launchRecommendations } from './startup'
import { getSiteUrl } from '@/lib/site-url'
import { getValidSellerAccessToken } from '@/lib/mercadopago-oauth'

const DAY = 86_400_000
const must = <T,>(r: { data: T; error: unknown }) => { if (r.error) throw r.error; return r.data }

/** Pedidos de los últimos 120 días, paginados para no perder ventas. */
export async function loadOrders() {
  const all: any[] = []
  for (let from = 0; ; from += 1000) {
    const page = must(await db.from('orders')
      .select('id, buyer_email, items, subtotal, shipping_cost, discount, total, order_status, payment_status, created_at, mercadopago_marketplace_fee')
      .gte('created_at', new Date(Date.now() - 120 * DAY).toISOString())
      .order('created_at', { ascending: false }).range(from, from + 999)) ?? []
    all.push(...page)
    if (page.length < 1000) return all
  }
}

export async function runBrand(brandId: string, orders: any[], deadline = 0) {
  const cfg: any = must(await db.from('bmi_settings').select('*').eq('brand_id', brandId).maybeSingle())
    ?? { tax_rate: 0.19, transport_unit: 0, competitor_sites: [] }
  const rows: any[] = must(await db.from('products').select('id, name_es, name_en, description_es, price, stock, cost_price, status, shipping_mode, product_shipping_groups(shipping_group_id), product_images(url, is_primary)').eq('brand_id', brandId)) ?? []
  const brand: any = must(await db.from('brands').select('owner_id, description, logo_url, banner_url').eq('id', brandId).maybeSingle()) ?? {}
  const shipping: any[] = brand.owner_id ? must(await db.from('shipping_groups').select('id, rate_rm, rate_sur, rate_norte, rate_extremo, rate_prioritario, free_shipping_threshold').eq('seller_id', brand.owner_id).eq('active', true)) ?? [] : []
  const products: BmiProduct[] = rows.map((p) => ({ id: p.id, name: p.name_en, nameEs: p.name_es, price: Number(p.price), stock: Number(p.stock) }))
  const costs: ProductCosts = Object.fromEntries(rows.map((p) => [p.id, p.cost_price == null ? null : Number(p.cost_price)]))
  const ids = new Set(rows.map((p) => p.id))
  const mine: FinanceOrderRow[] = orders.flatMap((o) => {
    const items = (o.items ?? []).filter((i: any) => ids.has(i.product_id))
      .map((i: any) => ({ productId: i.product_id, name: i.product_name ?? i.name, quantity: i.quantity ?? 1, price: Number(i.price ?? 0) }))
    return items.length ? [{ id: o.id, buyerEmail: o.buyer_email, items, subtotal: Number(o.subtotal), shippingCost: Number(o.shipping_cost ?? 0),
      discount: Number(o.discount ?? 0), total: Number(o.total), orderStatus: o.order_status, paymentStatus: o.payment_status,
      marketplaceFee: o.mercadopago_marketplace_fee == null ? null : Number(o.mercadopago_marketplace_fee), createdAt: o.created_at } as FinanceOrderRow] : []
  })

  // Señales del mercado primero; la comparación de competidores usa el tiempo restante.
  if (Date.now() < deadline) {
    const found: object[] = []
    const accessToken = await getValidSellerAccessToken(brandId).catch(() => null)
    const catalog = products.map((p) => p.nameEs || p.name).filter(Boolean)
    const market = await marketSignals(catalog, deadline, accessToken).catch(() => ({ signals: [], status: {
      mercadoLibreSearch: accessToken ? 'unavailable' as const : 'not_connected' as const,
      marketplaceSales: accessToken ? 'unavailable' as const : 'not_connected' as const, googleTrends: 'unavailable' as const,
    } }))
    found.push(...market.signals.map((data) => ({ brand_id: brandId, kind: 'trend', source: data.source, data })))
    must(await db.from('bmi_log').insert({ brand_id: brandId, event: 'market_refreshed', detail: { sources: market.status, signals: market.signals.length } }))
    if (products.length && Date.now() < deadline) {
      const start = (Math.floor(Date.now() / DAY) * 8) % products.length
      const names = [...products, ...products].slice(start, start + Math.min(8, products.length)).map((p) => p.nameEs || p.name)
      for (const site of cfg.competitor_sites) {
        if (Date.now() >= deadline) break
        try { found.push(...(await scanSite(site, names, deadline)).map((data) => ({ brand_id: brandId, kind: 'competitor', source: data.competitor.slice(0, 80), data }))) }
        catch (e) { must(await db.from('bmi_log').insert({ brand_id: brandId, event: 'source_failed', detail: { site, error: String(e) } })) }
      }
    }
    if (found.length) must(await db.from('bmi_records').insert(found))
  }

  const stats: any[] = must(await db.rpc('bmi_product_stats', { p_brand: brandId })) ?? []
  const web: WebStats = Object.fromEntries(stats.map((s) => [s.product_id, {
    views: Number(s.views), carts: Number(s.carts), checkouts: Number(s.checkouts ?? 0), purchases: Number(s.purchases ?? 0),
  }]))
  const records: any[] = must(await db.from('bmi_records').select('id, kind, data, source, created_at')
    .eq('brand_id', brandId).order('created_at', { ascending: false }).limit(1000)) ?? []
  const services: any[] = must(await db.from('services').select('id, name, price, is_active').eq('brand_id', brandId)) ?? []
  const appointments: any[] = must(await db.from('appointments').select('service_id, price, starts_at, status')
    .eq('brand_id', brandId).in('status', ['confirmed', 'done']).gte('starts_at', new Date(Date.now() - 90 * DAY).toISOString())) ?? []

  const traffic = must(await db.rpc('bmi_traffic', { p_brand: brandId })) as Traffic
  const tax = Number(cfg.tax_rate), transport = Number(cfg.transport_unit), feeRate = Number(cfg.payment_fee_rate ?? 0.035)
  const paidLines = mine.filter((o) => o.paymentStatus === 'completed' && o.orderStatus !== 'cancelled')
  const completedSales = paidLines.length + appointments.filter((appointment) => appointment.status === 'done').length
  const gross = paidLines.reduce((sum, o) => sum + o.items.reduce((n, i) => n + Number(i.price ?? 0) * Number(i.quantity ?? 0), 0), 0)
  const marketplaceFees = paidLines.reduce((sum, o) => {
    const lineGross = o.items.reduce((n, i) => n + Number(i.price ?? 0) * Number(i.quantity ?? 0), 0)
    return sum + (o.marketplaceFee == null ? 0 : Number(o.marketplaceFee) * Math.min(1, lineGross / Math.max(1, Number(o.subtotal ?? lineGross))))
  }, 0)
  const marketplaceRate = gross > 0 && marketplaceFees > 0 ? Math.min(0.2, marketplaceFees / gross) : 0.005
  const margins: Record<string, number> = {}
  for (const p of products) if (costs[p.id] != null) margins[p.id] = p.price / (1 + tax) - p.price * (feeRate + marketplaceRate) - costs[p.id]! - transport
  const sold: Record<string, number> = {}
  for (const o of mine) if (o.paymentStatus === 'completed' && o.orderStatus !== 'cancelled') for (const i of o.items) if (i.productId) sold[i.productId] = (sold[i.productId] ?? 0) + (i.quantity ?? 0)
  const seg = segments(mine)
  // Presupuesto: el que fijes o, si está vacío, 5 % de las ventas pagadas de 30 días.
  const auto = Math.round(mine.filter((o) => o.paymentStatus === 'completed' && o.orderStatus !== 'cancelled' && Date.parse(o.createdAt) > Date.now() - 30 * DAY)
    .reduce((t, o) => t + o.items.reduce((x, i) => x + (i.price ?? 0) * (i.quantity ?? 0), 0), 0) * 0.05 / 1000) * 1000
  const budget: number = cfg.ad_budget ?? auto
  const launch = launchRecommendations({
    brand: { description: brand.description ?? null, logo: brand.logo_url ?? null, banner: brand.banner_url ?? null },
    services: services.map((service) => ({ id: service.id, name: service.name, price: Number(service.price ?? 0), active: Boolean(service.is_active),
      bookings: appointments.filter((appointment) => appointment.service_id === service.id).length })),
    products: rows.map((p) => ({ id: p.id, name: p.name_es || p.name_en || 'Producto', price: Number(p.price ?? 0), stock: Number(p.stock ?? 0),
      cost: p.cost_price == null ? null : Number(p.cost_price), status: p.status ?? '', description: p.description_es ?? '',
      images: Array.isArray(p.product_images) ? p.product_images.length : 0, shippingMode: p.shipping_mode ?? 'blue_express',
      shippingGroupIds: Array.isArray(p.product_shipping_groups) ? p.product_shipping_groups.map((x: any) => x.shipping_group_id) : [] })),
    shipping: shipping.map((s) => ({ id: s.id, rates: [s.rate_rm, s.rate_sur, s.rate_norte, s.rate_extremo, s.rate_prioritario], freeThreshold: s.free_shipping_threshold == null ? null : Number(s.free_shipping_threshold) })),
    feeRate, taxRate: tax, transportUnit: transport, paidOrders: completedSales,
  })
  const history: any[] = must(await db.from('bmi_actions').select('*').eq('brand_id', brandId)) ?? []
  const measured: any[] = must(await db.from('bmi_log').select('rec_key, detail').eq('brand_id', brandId).eq('event', 'measured').order('created_at')) ?? []
  const latestMarket = new Map<string, any>()
  for (const r of records.filter((x) => x.kind === 'trend')) {
    const key = `${r.source}:${r.data.signal}:${String(r.data.keyword).toLowerCase()}`
    if (!latestMarket.has(key)) latestMarket.set(key, { ...r.data, source: r.source, createdAt: r.created_at })
  }
  const marketRows = [...latestMarket.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 20)
  const marketRefresh: any = must(await db.from('bmi_log').select('detail, created_at').eq('brand_id', brandId).eq('event', 'market_refreshed').order('created_at', { ascending: false }).limit(1).maybeSingle())
  const base = [...launch, ...analyze(mine, products, costs, web, feeRate, Date.now(), tax, transport, marketplaceRate), ...analyzeExternal(mine, products, web, records),
    ...analyzeServices(services, appointments), ...segmentActions(seg),
    ...adPlan(products, margins, sold, traffic, budget, getSiteUrl())]
  // Si no hay otra acción de alcance, propone dar visibilidad al producto menos visto.
  const hidden = products.filter((p) => p.stock > 0).sort((a, b) => (web[a.id]?.views ?? 0) - (web[b.id]?.views ?? 0))[0]
  if (hidden && !base.some((r) => r.area === 'Marketing' || r.area === 'Publicidad') && paidLines.length > 0) base.push({
    key: `reach:${hidden.id}:${new Date().toISOString().slice(0, 7)}`, area: 'Marketing', priority: 2, productId: hidden.id,
    title: `Poca visibilidad: ${hidden.nameEs || hidden.name}`, evidence: `${web[hidden.id]?.views ?? 0} visitas en 30 días y ${hidden.stock} unidades en stock.`,
    action: `Publica ${hidden.nameEs || hidden.name} en tus redes con un enlace a su ficha y destácalo en tu tienda.` })
  const recs = learn([...new Map(base.map((r) => [r.key, r])).values()], [...new Map(measured.map((m) => [m.rec_key, { rec_key: m.rec_key as string, outcome: m.detail.outcome as string }])).values()])

  const snapshot = (id: string | null) =>
    metrics(mine, id, id ? web[id]?.views ?? 0 : 0, products.find((p) => p.id === id)?.stock ?? 0)
  // Medir las acciones realizadas a los 7, 30, 90 y 365 días.
  for (const h of history.filter((x) => x.status === 'accepted' && x.done_at && x.baseline)) {
    const elapsed = (Date.now() - Date.parse(h.done_at)) / DAY
    const days = [7, 30, 90, 365].filter((d) => d <= elapsed).pop()
    if (!days || h.result?.days >= days) continue
    const window = days === 7 ? 7 : 14
    const id = h.product_id
    const raw = metrics(mine, id, id ? web[id]?.views ?? 0 : 0, products.find((p) => p.id === id)?.stock ?? 0, Date.parse(h.done_at) + days * DAY, window)
    const after = { ...raw, units: Math.round((raw.units * 14) / window), days }
    const outcome = verdict(h.area, h.baseline, after)
    must(await db.from('bmi_actions').update({ outcome, result: after, seen: false, ...(days === 365 ? { status: 'closed' } : {}) }).eq('brand_id', brandId).eq('rec_key', h.rec_key))
    must(await db.from('bmi_log').insert({ brand_id: brandId, event: 'measured', rec_key: h.rec_key, detail: { days, before: h.baseline, after, outcome } }))
  }

  // Sincronizar sin pisar la decisión de la persona; una acción cerrada puede volver a los 30 días.
  const known = new Map(history.map((h) => [h.rec_key, h]))
  must(await db.from('bmi_actions').update({ active: false }).eq('brand_id', brandId))
  for (const r of recs) {
    const old = known.get(r.key)
    const reopen = (old?.status === 'closed' && Date.now() - Date.parse(old.done_at) > 395 * DAY)
      || (old?.status === 'accepted' && r.area === 'Inventario' && Date.now() - Date.parse(old.done_at) > 30 * DAY)
    const row = { area: r.area, priority: r.priority, title: r.title, evidence: r.evidence, action: r.action, product_id: r.productId ?? null, active: true,
      ...(reopen ? { status: 'new', seen: false, outcome: null, baseline: null, result: null, done_at: null } : {}) }
    must(old ? await db.from('bmi_actions').update(row).eq('brand_id', brandId).eq('rec_key', r.key)
      : await db.from('bmi_actions').upsert({ brand_id: brandId, rec_key: r.key, ...row }))
    if (!old) must(await db.from('bmi_log').insert({ brand_id: brandId, event: 'created', rec_key: r.key }))
  }
  const DAYS30 = 30 * DAY
  const facts = rows.map((p) => ({ id: p.id as string, name: (p.name_es || p.name_en) as string, price: Number(p.price), stock: Number(p.stock), cost: costs[p.id],
    units: metrics(mine, p.id, 0, 0, Date.now(), 30).units, previous: metrics(mine, p.id, 0, 0, Date.now() - DAYS30, 30).units, views: web[p.id]?.views ?? 0,
    margin: margins[p.id] == null ? null : Math.round(margins[p.id]),
    rivals: records.filter((r) => r.kind === 'competitor' && (r.data.product === p.name_es || r.data.product === p.name_en)).slice(0, 4)
      .map((r) => ({ name: String(r.data.competitor), price: Number(r.data.price), url: r.data.url as string | undefined })) }))
  return { segments: seg, traffic, sites: cfg.competitor_sites as string[], facts, snapshot,
    market: { signals: marketRows, sourceStatus: marketRefresh?.detail?.sources ?? null,
      hasMarketplaceSales: marketRows.some((r) => r.signal === 'marketplace_bestseller'),
      hasMarketplaceSearch: marketRows.some((r) => r.signal === 'marketplace_search'),
      lastUpdated: marketRefresh?.created_at ?? marketRows[0]?.createdAt ?? null },
    vars: { tax, transport, feeRate, budget, autoBudget: cfg.ad_budget == null }, stage: completedSales === 0 ? 'first_sales' : 'growth',
    launchSummary: { paidOrders: completedSales, products: products.length, activeProducts: rows.filter((p) => p.status === 'active' && Number(p.stock) > 0 && Number(p.price) > 0).length,
      visits: traffic.sessions } }
}
