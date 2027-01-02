import { isPaid, verdict } from '@/lib/bmi/strategy'
import { isPrivateAddress, sameProduct, jsonLdProduct } from '@/lib/bmi/public-data'
import { launchRecommendations } from '@/lib/bmi/startup'
import { analyze } from '@/lib/bmi/engine'
import { analyzeExternal } from '@/lib/bmi/modules'

test('veredicto y lectura de precios públicos', () => {
  const s = (units: number) => ({ units, views: 0, stock: 1 })
  expect(verdict('Ventas', s(10), s(15))).toBe('worked')
  expect(verdict('Ventas', s(1), s(2))).toBe('inconclusive')
  expect(sameProduct('Protector Solar SPF 50', 'protector-solar-spf-30')).toBe(false)
  expect(jsonLdProduct('<script type="application/ld+json">{"@type":"Product","name":"X","offers":{"price":"9990","priceCurrency":"CLP"}}</script>')?.price).toBe(9990)
})

test('usa solo pagos completados y bloquea direcciones privadas o reservadas', () => {
  const order = { id: 'o', items: [], total: 0, orderStatus: 'processing', createdAt: new Date().toISOString() }
  expect(isPaid({ ...order, paymentStatus: 'completed' })).toBe(true)
  expect(isPaid({ ...order, paymentStatus: 'pending' })).toBe(false)
  expect(isPrivateAddress('127.0.0.1', 4)).toBe(true)
  expect(isPrivateAddress('192.0.2.5', 4)).toBe(true)
  expect(isPrivateAddress('8.8.8.8', 4)).toBe(false)
  expect(isPrivateAddress('::ffff:7f00:1', 6)).toBe(true)
})

test('no usa un playbook fijo y evita marcar el producto sin tráfico como fallido', () => {
  const plan = launchRecommendations({
    brand: { description: 'Cuidado de piel', logo: null, banner: null },
    products: [{ id: 'p1', name: 'Crema', price: 12000, stock: 8, cost: 4000, status: 'active', description: 'Crema hidratante para uso diario.', images: 1, shippingMode: 'blue_express', shippingGroupIds: [] }],
    services: [], shipping: [], feeRate: 0.035, taxRate: 0.19, transportUnit: 1000, paidOrders: 0,
  })
  expect(plan.some((r) => r.key === 'launch:images:p1')).toBe(true)
  expect(plan.some((r) => r.key.startsWith('launch:organic:'))).toBe(false)
  expect(plan.some((r) => r.key.startsWith('launch:paid-stop:'))).toBe(false)
  expect(analyze([], [{ id: 'p1', name: 'Crema', price: 12000, stock: 8 }], { p1: 4000 }, {}, 0.035).some((r) => r.title.includes('no se vende'))).toBe(false)
})

test('distingue ventas reales de búsquedas y fundamenta una coincidencia de catálogo', () => {
  const product = { id: 'p1', name: 'Serum Retinol Facial', price: 12000, stock: 8 }
  const bestseller = analyzeExternal([], [product], {}, [{ id: 'm1', kind: 'trend', created_at: new Date().toISOString(), source: 'Mercado Libre Chile',
    data: { keyword: 'Serum facial con Retinol', signal: 'marketplace_bestseller', rank: 1, soldQuantity: 500, price: 9990, source: 'Mercado Libre Chile' } }])
  expect(bestseller[0].evidence).toContain('500')
  expect(bestseller[0].action).toContain('no garantiza tus ventas')
  const rising = analyzeExternal([], [product], {}, [{ id: 'g1', kind: 'trend', created_at: new Date().toISOString(), source: 'Google Trends Chile',
    data: { keyword: 'retinol', signal: 'rising_search', rank: 2, approxTraffic: '2000+' } }])
  expect(rising[0].evidence).toContain('no equivale a ventas')
})
