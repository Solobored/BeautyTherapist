import type { Recommendation } from './engine'

export type LaunchBrand = {
  description: string | null
  logo: string | null
  banner: string | null
}
export type LaunchProduct = {
  id: string
  name: string
  price: number
  stock: number
  cost: number | null
  status: string
  description: string
  images: number
  shippingMode: string
  shippingGroupIds: string[]
}
export type LaunchShipping = { id: string; rates: (number | null)[]; freeThreshold: number | null }
export type LaunchService = { id: string; name: string; price: number; active: boolean; bookings: number }

const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`

/** Recomendaciones para conseguir las primeras visitas y ventas usando el catálogo actual. */
export function launchRecommendations(input: {
  brand: LaunchBrand
  products: LaunchProduct[]
  services?: LaunchService[]
  shipping: LaunchShipping[]
  feeRate: number
  taxRate: number
  transportUnit: number
  paidOrders: number
}): Recommendation[] {
  const { brand, products, services = [], shipping, feeRate, taxRate, transportUnit, paidOrders } = input
  const out: Recommendation[] = []
  const add = (key: string, area: Recommendation['area'], priority: Recommendation['priority'], title: string, evidence: string, action: string, productId?: string) =>
    out.push({ key, area, priority, title, evidence, action, ...(productId ? { productId } : {}) })

  if (!brand.description?.trim() || !brand.logo || !brand.banner) {
    const missing = [!brand.description?.trim() && 'descripción clara de la marca', !brand.logo && 'logo', !brand.banner && 'imagen de portada'].filter(Boolean)
    add('launch:brand-profile', 'Marketing', 1, 'Completa la presentación de tu tienda', `Falta ${missing.join(', ')} en el perfil público.`,
      'En “Mi marca”, explica qué ofreces, para quién es y qué te diferencia. Sube un logo legible y una portada con tus productos o servicios.')
  }
  const bookableServices = services.filter((s) => s.active && s.price > 0)
  if (products.length === 0 && !bookableServices.length) {
    add('launch:catalog', 'Inventario', 1, 'Agrega tu primer producto o servicio', 'El catálogo de esta marca está vacío.',
      'Publica primero 3 a 5 opciones que puedas entregar ahora. Para cada una agrega precio, stock, costo, fotos propias y una descripción que explique para quién sirve y cómo se entrega.')
  }

  for (const service of bookableServices) if (!service.bookings) add(`launch:service:${service.id}`, 'Servicios', 2, `Promociona ${service.name} con una reserva fácil`,
    `Está activo a ${clp(service.price)} y todavía no registra citas confirmadas o realizadas.`,
    'Publica qué incluye, duración, ubicación o modalidad y horarios disponibles. Comparte el enlace de reserva en tus redes y con clientes anteriores que acepten recibir novedades.')

  if (products.length === 0) return out

  for (const p of products) {
    if (p.status !== 'active') add(`launch:inactive:${p.id}`, 'Inventario', 1, `${p.name} no está publicado`,
      `Estado actual: ${p.status || 'sin estado'}.`, 'Revisa precio, stock, fotos y envío; luego actívalo para que aparezca en tu tienda.', p.id)
    if (!(p.price > 0)) add(`launch:price:${p.id}`, 'Precios', 1, `Define el precio de ${p.name}`,
      'El precio está vacío o no es mayor que cero.', 'Fija un precio que cubra el producto, el envío que absorbes, IVA y comisiones; deja anotado el margen antes de promocionarlo.', p.id)
    if (p.stock <= 0) add(`launch:stock:${p.id}`, 'Inventario', 1, `${p.name} no tiene unidades disponibles`,
      'El stock registrado es cero.', 'Actualiza las unidades que realmente puedes entregar o deja el producto como borrador hasta reponer.', p.id)
    if (p.cost == null) add(`launch:cost:${p.id}`, 'Precios', 1, `Registra cuánto te cuesta ${p.name}`,
      'No hay costo unitario guardado, así que no se puede saber si una venta dejaría utilidad.',
      'Ingresa el costo de compra o producción en “Costos”. Incluye empaque y otros costos variables por unidad.', p.id)
    if (p.description.trim().length < 100) add(`launch:description:${p.id}`, 'Marketing', 2, `Explica mejor qué ofrece ${p.name}`,
      `La descripción tiene ${p.description.trim().length} caracteres.`,
      'Añade para quién es, qué necesidad atiende, cómo se usa, contenido o medidas, despacho y una respuesta breve a la duda más común.', p.id)
    if (p.images < 2) add(`launch:images:${p.id}`, 'Marketing', 2, `Agrega fotos de ${p.name}`,
      `Hay ${p.images} foto(s); con una sola imagen cuesta mostrar detalles y escala.`,
      'Sube al menos una foto clara del producto y otra mostrando tamaño, textura, resultado esperado o cómo se entrega. Usa imágenes reales y evita prometer resultados no comprobados.', p.id)
    if (p.shippingMode === 'custom_group' && (!p.shippingGroupIds.length || !p.shippingGroupIds.some((id) => shipping.some((s) => s.id === id && (s.rates.some((r) => r != null && r > 0) || s.freeThreshold != null))))) {
      add(`launch:shipping:${p.id}`, 'Ventas', 1, `Revisa el despacho de ${p.name}`,
        'Usa envío por grupo, pero no encontramos un grupo asignado con tarifas por zona.',
        'En “Envíos”, crea o asigna un grupo y completa sus tarifas reales. Si el envío es gratis, confirma que el precio del producto cubra ese costo.', p.id)
    }
  }

  const active = products.filter((p) => p.status === 'active' && p.stock > 0 && p.price > 0)
  const candidates = active.slice().sort((a, b) => {
    const margin = (p: LaunchProduct) => p.cost == null ? -Infinity : p.price / (1 + taxRate) - p.price * (feeRate + 0.005) - p.cost - transportUnit
    const ma = margin(a), mb = margin(b)
    if (Number.isFinite(ma) && Number.isFinite(mb)) return mb - ma
    if (Number.isFinite(ma)) return -1
    if (Number.isFinite(mb)) return 1
    return b.stock - a.stock
  })
  const pick = candidates[0]
  if (pick) {
    const margin = pick.cost == null ? null : pick.price / (1 + taxRate) - pick.price * (feeRate + 0.005) - pick.cost - transportUnit
    if (paidOrders === 0 && margin != null && margin <= 0) add(`launch:paid-stop:${pick.id}`, 'Publicidad', 1, 'No pagues anuncios para este producto todavía',
      `Con los datos guardados, el margen estimado es ${clp(margin)} por unidad antes de otros costos no registrados.`,
      'Corrige costo, precio, comisión o envío primero. Un anuncio puede traer clics y aun así hacerte perder dinero.', pick.id)
    else if (paidOrders === 0 && margin == null) add(`launch:paid-cost:${pick.id}`, 'Publicidad', 2, 'Calcula el margen antes de invertir en anuncios',
      `Hay stock de ${pick.name}, pero falta su costo unitario.`,
      'Registra costo y cuánto envío absorbes. Después prueba un presupuesto pequeño que puedas perder y mide visitas, carritos y compras antes de aumentarlo.', pick.id)
  }

  return out
}
