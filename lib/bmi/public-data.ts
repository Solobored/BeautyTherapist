/** Lee páginas y feeds públicos. Sin IA ni APIs: robots.txt, sitemap, JSON-LD y RSS. */
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { request as httpsRequest } from 'node:https'

const UA = 'BeautyTherapistBMI/1.0'
const words = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9]+/g) ?? []

/** Coincide si están todas las medidas y al menos 80 % de las palabras del producto. */
export function sameProduct(mine: string, other: string) {
  const a = words(mine), b = new Set(words(other))
  return a.length >= 2 && a.filter((w) => /\d/.test(w)).every((w) => b.has(w)) && a.filter((w) => b.has(w)).length / a.length >= 0.8
}

export function isPrivateAddress(address: string, family: number): boolean {
  const value = address.toLowerCase().split('%')[0]
  if (family === 4) {
    const parts = value.split('.').map(Number)
    const [a, b] = parts
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || (b === 0 && parts[2] === 0) || (b === 88 && parts[2] === 99))) ||
      (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19 || b === 51)) ||
      (a === 203 && b === 0 && parts[2] === 113) || (a === 192 && b === 0 && parts[2] === 2) ||
      (a === 198 && b === 51 && parts[2] === 100)
  }
  if (value.startsWith('::ffff:')) {
    const mapped = value.slice(7)
    if (mapped.includes('.')) return isPrivateAddress(mapped, 4)
    const blocks = mapped.split(':')
    const first = Number.parseInt(blocks.at(-2) ?? '', 16)
    const last = Number.parseInt(blocks.at(-1) ?? '', 16)
    if (Number.isFinite(first) && Number.isFinite(last)) {
      return isPrivateAddress(`${first >>> 8}.${first & 255}.${last >>> 8}.${last & 255}`, 4)
    }
    return true
  }
  return value === '::' || value === '::1' || value.startsWith('2001:db8:') || value.startsWith('fc') || value.startsWith('fd') ||
    value.startsWith('fe8') || value.startsWith('fe9') || value.startsWith('fea') || value.startsWith('feb') || value.startsWith('ff')
}

async function get(url: string, deadline = 0, extraHeaders: Record<string, string> = {}) {
  const u = new URL(url)
  if (u.protocol !== 'https:' || u.port || isIP(u.hostname)) throw new Error('URL no permitida')
  const timeoutMs = deadline ? Math.min(5_000, deadline - Date.now()) : 5_000
  if (timeoutMs <= 0) throw new Error('Plazo de consulta agotado')
  const ips = await lookup(u.hostname, { all: true })
  if (!ips.length || ips.some((i) => isPrivateAddress(i.address, i.family))) throw new Error('Host privado o no permitido')
  const pinned = ips[0]
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    const req = httpsRequest(u, {
      method: 'GET',
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xml,application/rss+xml,application/json,text/plain', ...extraHeaders },
      servername: u.hostname,
      lookup: (_hostname, _options, callback) => callback(null, pinned.address, pinned.family),
      timeout: timeoutMs,
    }, (res) => {
      if ((res.statusCode ?? 500) < 200 || (res.statusCode ?? 500) >= 300) {
        res.resume()
        reject(new Error(`HTTP ${res.statusCode ?? 500}`))
        return
      }
      res.on('data', (chunk: Buffer | string) => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        size += buffer.length
        if (size > 5_000_000) {
          req.destroy(new Error('Respuesta demasiado grande'))
          return
        }
        chunks.push(buffer)
      })
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(new Error('Tiempo de espera agotado')))
    req.on('error', reject)
    req.end()
  })
}

const locs = (xml: string) => [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?([^<\]]+)/g)].map((m) => m[1].trim().replace(/&amp;/g, '&'))

/** Precio desde el JSON-LD schema.org/Product de una página. */
export function jsonLdProduct(html: string): { name: string; price: number } | null {
  for (const m of html.matchAll(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const root = JSON.parse(m[1])
      const node = [root, ...(root['@graph'] ?? [])].flat().find((n: any) => n?.['@type'] === 'Product')
      const offer = [node?.offers].flat()[0]
      const price = Math.round(Number(offer?.price ?? offer?.lowPrice))
      if (node?.name && price > 0 && (!offer.priceCurrency || offer.priceCurrency === 'CLP')) return { name: String(node.name), price }
    } catch { /* bloque inválido */ }
  }
  return null
}

export async function scanSite(site: string, products: string[], deadline: number) {
  const host = site.replace(/^https?:\/\//, '').split('/')[0]
  const robots = await get(`https://${host}/robots.txt`, deadline).catch(() => '')
  const general = robots.split(/(?=^user-agent:)/im).find((g) => /^user-agent:\s*\*/i.test(g)) ?? ''
  const banned = [...general.matchAll(/^disallow:\s*([^\s*]+)/gim)].map((m) => m[1])
  const allowed = (url: string) => new URL(url).hostname === host && !banned.some((b) => new URL(url).pathname.startsWith(b))

  if (Date.now() >= deadline) return []
  let urls = locs(await get(`https://${host}/sitemap.xml`, deadline))
  const children = urls.filter((u) => u.includes('.xml')).sort((a, b) => Number(/product/i.test(b)) - Number(/product/i.test(a))).slice(0, 2)
  for (const child of children) {
    if (Date.now() >= deadline) break
    if (allowed(child)) urls = urls.concat(locs(await get(child, deadline).catch(() => '')))
  }

  const found: { product: string; competitor: string; price: number; url: string }[] = []
  for (const product of products) {
    if (Date.now() > deadline) break
    const url = urls.find((u) => { try { return allowed(u) && sameProduct(product, new URL(u).pathname) } catch { return false } })
    const page = url && jsonLdProduct(await get(url, deadline).catch(() => ''))
    if (url && page && sameProduct(product, page.name)) found.push({ product, competitor: host, price: page.price, url })
  }
  return found
}

export type MarketSignal = {
  keyword: string
  source: 'Google Trends Chile' | 'Mercado Libre Chile'
  signal: 'rising_search' | 'marketplace_search' | 'marketplace_bestseller'
  rank: number | null
  approxTraffic?: string
  soldQuantity?: number | null
  price?: number | null
  url: string
  observedAt: string
}
export type MarketSourceStatus = {
  mercadoLibreSearch: 'available' | 'unavailable' | 'not_connected'
  marketplaceSales: 'available' | 'unavailable' | 'not_connected'
  googleTrends: 'available' | 'unavailable'
}
export type MarketSnapshot = { signals: MarketSignal[]; status: MarketSourceStatus }

const xmlText = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim()
const tag = (xml: string, name: string) => {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return xml.match(new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i'))?.[1]
}

/** Lee señales públicas de búsqueda y de productos destacados vendidos en Chile. */
export async function marketSignals(catalog: string[], deadline = 0, accessToken?: string | null): Promise<MarketSnapshot> {
  const signals: MarketSignal[] = []
  const status: MarketSourceStatus = { mercadoLibreSearch: accessToken ? 'unavailable' : 'not_connected',
    marketplaceSales: accessToken ? 'unavailable' : 'not_connected', googleTrends: 'unavailable' }
  const observedAt = new Date().toISOString()

  // Mercado Libre clasifica sus tendencias semanalmente; requiere el OAuth de la cuenta conectada.
  if (accessToken && Date.now() < deadline) {
    const headers = { Authorization: `Bearer ${accessToken}` }
    try {
      const data = JSON.parse(await get('https://api.mercadolibre.com/trends/MLC', deadline, headers))
      if (Array.isArray(data)) status.mercadoLibreSearch = 'available'
      if (Array.isArray(data)) for (const [index, item] of data.slice(0, 50).entries()) {
        if (typeof item?.keyword !== 'string' || typeof item?.url !== 'string') continue
        signals.push({ keyword: item.keyword.trim().slice(0, 160), source: 'Mercado Libre Chile', signal: 'marketplace_search', rank: index + 1,
          url: item.url, observedAt })
      }
    } catch { /* La fuente de búsquedas no siempre está habilitada para todas las cuentas OAuth. */ }

    // Los destacados por categoría aportan una señal de ventas, distinta a una búsqueda en tendencia.
    try {
      const categories = JSON.parse(await get('https://api.mercadolibre.com/sites/MLC/categories', deadline, headers))
      const beauty = Array.isArray(categories) ? categories.find((c: any) => /belleza y cuidado personal/i.test(String(c?.name))) : null
      if (beauty?.id && Date.now() < deadline) {
        const highlights = JSON.parse(await get(`https://api.mercadolibre.com/highlights/MLC/category/${encodeURIComponent(beauty.id)}`, deadline, headers))
        if (Array.isArray(highlights?.content)) status.marketplaceSales = 'available'
        const top = Array.isArray(highlights?.content) ? highlights.content.slice(0, 12) : []
        const items = await Promise.all(top.slice(0, 8).map(async (entry: any, index: number) => {
          if (!/^MLC\d+$/.test(String(entry?.id ?? ''))) return null
          try {
            const item = JSON.parse(await get(`https://api.mercadolibre.com/items/${entry.id}`, deadline, headers))
            const title = typeof item?.title === 'string' ? item.title.trim() : ''
            const price = Math.round(Number(item?.price))
            const sold = Number(item?.sold_quantity)
            if (!title || !Number.isFinite(price) || price <= 0) return null
            return { keyword: title.slice(0, 160), source: 'Mercado Libre Chile' as const, signal: 'marketplace_bestseller' as const,
              rank: index + 1, soldQuantity: Number.isFinite(sold) ? sold : null, price,
              url: typeof item.permalink === 'string' ? item.permalink : `https://www.mercadolibre.cl/`, observedAt }
          } catch { return null }
        }))
        signals.push(...items.filter((x): x is MarketSignal => Boolean(x)))
      }
    } catch { /* Se conserva la señal de Trends/RSS si destacados no responde. */ }
  }

  // Google Trends RSS aporta temas que suben en búsquedas; su aproximación no representa ventas.
  if (Date.now() < deadline) {
    const url = 'https://trends.google.com/trending/rss?geo=CL'
    try {
      const xml = await get(url, deadline)
      status.googleTrends = 'available'
      const terms = new Set(['piel', 'skincare', 'serum', 'maquillaje', 'solar', 'crema', 'cabello', 'belleza', 'labial', 'perfume', 'colageno', 'retinol',
        ...catalog.flatMap(words).filter((w) => w.length > 5)])
      const items = [...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].map((m) => m[1])
      for (const [index, item] of items.entries()) {
        const title = tag(item, 'title')
        const keyword = title ? xmlText(title) : ''
        if (!keyword || !words(keyword).some((w) => terms.has(w))) continue
        const approxTraffic = tag(item, 'ht:approx_traffic') ?? tag(item, 'approx_traffic')
        const link = tag(item, 'link')
        signals.push({ keyword: keyword.slice(0, 160), source: 'Google Trends Chile', signal: 'rising_search', rank: index + 1,
          ...(approxTraffic ? { approxTraffic: xmlText(approxTraffic).slice(0, 30) } : {}),
          url: link ? xmlText(link) : url, observedAt })
      }
    } catch { /* Un fallo temporal no impide usar señales de Mercado Libre. */ }
  }
  return { signals, status }
}

/** Compatibilidad para llamadas antiguas del análisis. */
export const trendSignals = marketSignals

/** Lee una página de producto pegada por la persona y la compara con el catálogo. */
export async function readPage(url: string, products: string[]) {
  const page = jsonLdProduct(await get(url).catch(() => ''))
  const product = page && products.find((p) => sameProduct(p, page.name))
  return page && product ? [{ product, competitor: new URL(url).hostname, price: page.price, url }] : []
}
