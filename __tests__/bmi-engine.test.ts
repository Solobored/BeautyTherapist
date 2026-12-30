import { analyze, ordersByProduct, unitsSold } from '@/lib/bmi/engine'
import { analyzeExternal, analyzeServices, campaignStats, parseRows, type BmiRecord } from '@/lib/bmi/modules'

const now = Date.parse('2026-12-29T12:00:00Z')
const paidOrder = {
  id: 'order-1', paymentStatus: 'completed', orderStatus: 'pending', total: 1000,
  createdAt: '2026-12-20T12:00:00Z', items: [{ productId: 'a', quantity: 3 }],
}

it('uses only paid orders for sales, bundles, and conversion', () => {
  const unpaid = { ...paidOrder, id: 'order-2', paymentStatus: 'pending' }
  expect(unitsSold([paidOrder, unpaid], now - 30 * 86_400_000, now)).toEqual({ a: 3 })
  expect(ordersByProduct([paidOrder, unpaid], now - 30 * 86_400_000, now)).toEqual({ a: 1 })
  const recommendations = analyze([unpaid], [{ id: 'a', name: 'Serum', price: 1000, stock: 100 }], { a: 100 },
    { a: { views: 100, carts: 10 } }, 0.035, now)
  expect(recommendations.find((r) => r.key === 'conv:a')?.evidence).toContain('0 pedidos pagados')
})

it('detects low stock and low margin from real paid sales', () => {
  const recommendations = analyze([paidOrder], [{ id: 'a', name: 'Serum', price: 1000, stock: 1 }], { a: 950 }, {}, 0.035, now)
  expect(recommendations.map((r) => r.key)).toEqual(expect.arrayContaining(['low:a', 'margin:a']))
})

it('validates imports and creates competitor, trend and advertising recommendations', () => {
  expect(parseRows('competitor', 'Serum;Rival;mil')).toBeNull()
  expect(parseRows('competitor', 'Serum;Rival;1000')).toHaveLength(1)
  const makeRecord = (kind: BmiRecord['kind'], text: string, day: string): BmiRecord => ({
    id: `${kind}-${day}`, kind, created_at: day, source: 'Prueba', data: parseRows(kind, text)![0],
  })
  const records = [
    makeRecord('competitor', 'Serum;Rival;1000', '2026-12-28T12:00:00Z'),
    makeRecord('trend', 'serum;10;20', '2026-12-28T12:00:00Z'),
    makeRecord('campaign', 'TikTok;100;50;1', '2026-12-28T12:00:00Z'),
  ]
  const recs = analyzeExternal([], [{ id: 'a', name: 'Serum', price: 2000, stock: 5 }], {}, records, now)
  expect(recs.map((r) => r.key)).toEqual(expect.arrayContaining(['comp:a', 'trend:serum', 'ads:tiktok']))
  expect(campaignStats(records, 1000, now)[0].roas).toBe(0.5)
})

it('tracks competitor price changes and service booking declines', () => {
  const records: BmiRecord[] = [
    { id: 'new', kind: 'competitor', data: { product: 'Serum', competitor: 'Rival', price: 1500 }, created_at: '2026-12-29T10:00:00Z' },
    { id: 'old', kind: 'competitor', data: { product: 'Serum', competitor: 'Rival', price: 1000 }, created_at: '2026-12-20T10:00:00Z' },
  ]
  const change = analyzeExternal([], [{ id: 'a', name: 'Serum', price: 2000, stock: 5 }], {}, records, now)
  expect(change.map((r) => r.key)).toContain('comp-change:serum:rival:1500')
  const appointments = [35, 40, 45].map((day) => ({
    service_id: 's', price: 1000, status: 'confirmed' as const,
    starts_at: new Date(now - day * 86_400_000).toISOString(),
  }))
  const serviceRecs = analyzeServices([{ id: 's', name: 'Facial', price: 1000, is_active: true }], appointments, now)
  expect(serviceRecs.map((r) => r.key)).toContain('service-drop:s')
})
