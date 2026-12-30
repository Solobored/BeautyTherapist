'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { sellerApiHeaders } from '@/hooks/use-seller-products'
import { campaignStats, customerStats, FORMATS, type BmiRecord, type Kind } from '@/lib/bmi/modules'
import { unitsSold, type BmiProduct, type WebStats } from '@/lib/bmi/engine'
import { Panel } from './ui'
import type { SellerFinance } from './use-seller-finance'

const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`
const field = 'w-full rounded-lg border bg-background p-2 text-sm'
const KINDS: Record<Kind, string> = { competitor: 'Competencia', trend: 'Tendencias', campaign: 'Publicidad' }

function Table({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">Aún no hay datos.</p>
  return (
    <div className="overflow-x-auto"><table className="w-full text-left text-sm tabular-nums">
      <thead><tr>{head.map((h) => <th key={h} className="py-1 pr-3 font-medium text-muted-foreground">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i} className="border-t">{r.map((c, j) => <td key={j} className="py-1 pr-3">{c}</td>)}</tr>)}</tbody>
    </table></div>
  )
}

export function BmiModulesPanel({ fin, products, web, records, seller, reload }: {
  fin: SellerFinance; products: BmiProduct[]; web: WebStats; records: BmiRecord[]
  seller: { email: string; brandName: string }; reload: () => Promise<void>
}) {
  const [kind, setKind] = useState<Kind>('competitor')
  const [text, setText] = useState('')
  const [source, setSource] = useState('Importación manual')
  const [budget, setBudget] = useState(100000)
  const [pid, setPid] = useState('')
  const [off, setOff] = useState(20)

  const call = async (url: string, init: RequestInit) => {
    const res = await fetch(url, { ...init, headers: { ...sellerApiHeaders(seller), 'Content-Type': 'application/json' } })
    if (!res.ok) { toast.error((await res.json().catch(() => ({}))).error || 'No se pudo guardar'); return false }
    await reload()
    return true
  }
  const save = async () => { if (await call('/api/seller/bmi/records', { method: 'POST', body: JSON.stringify({ kind, text, source }) })) setText('') }

  const sold = unitsSold(fin.orders, Date.now() - 30 * 86_400_000, Date.now() + 1)
  const c = customerStats(fin.orders)
  const t = fin.report.current
  const p = products.find((x) => x.id === pid) ?? products[0]
  const cost = p ? fin.productCosts[p.id] : null
  const price = p ? p.price * (1 - off / 100) : 0

  return (
    <div className="space-y-4">
      <Panel title="Ventas y rentabilidad" description="Periodo seleccionado">
        <p className="mb-3 text-sm">Ventas netas {clp(t.netSales)}, utilidad estimada {clp(t.netProfit)}, margen {Math.round(t.margin * 100)} %.</p>
        <Table head={['Producto', 'Unidades', 'Ventas', 'Utilidad']} rows={fin.report.byProduct.slice(0, 8).map((r) => [r.name, r.units, clp(r.netSales), r.costKnown ? clp(r.profit) : 'Sin costo'])} />
      </Panel>
      <Panel title="Inventario y conversión" description="Últimos 30 días. El seguimiento web respeta el consentimiento de cookies">
        <Table head={['Producto', 'Stock', 'Días', 'Visitas', 'Carrito', 'Checkout', 'Compras', 'Unidades']} rows={products.map((x) => {
          const w = web[x.id]
          return [x.nameEs || x.name, x.stock, sold[x.id] ? Math.ceil(x.stock / (sold[x.id] / 30)) : 'Sin ventas', w?.views ?? 0, w?.carts ?? 0, w?.checkouts ?? 0, w?.purchases ?? 0, sold[x.id] ?? 0]
        })} />
      </Panel>
      <Panel title="Clientes">
        <p className="text-sm">{c.nuevos} con una compra, {c.recurrentes} recurrentes, {c.perdidos} inactivos. Ticket promedio {clp(c.ticket)}.</p>
      </Panel>
      {p && (
        <Panel title="Simulador de descuento">
          <div className="grid gap-2 sm:grid-cols-2">
            <select aria-label="Producto" className={field} value={p.id} onChange={(e) => setPid(e.target.value)}>{products.map((x) => <option key={x.id} value={x.id}>{x.nameEs || x.name}</option>)}</select>
            <label className="text-sm">Descuento %<input type="number" min={0} max={90} className={field} value={off} onChange={(e) => setOff(Math.min(90, Math.max(0, Number(e.target.value))))} /></label>
          </div>
          <p className="mt-2 text-sm">Precio {clp(price)}. {cost == null ? 'Carga el costo para ver la ganancia.' : `Ganancia por unidad ${clp(price * (1 - fin.paymentFeeRate) - cost)}.`}</p>
        </Panel>
      )}
      <Panel title="Publicidad" description="Reparto sugerido según el retorno de tus campañas, con 10 % libre para pruebas">
        <label className="text-sm">Presupuesto<input type="number" min={0} className={field} value={budget} onChange={(e) => setBudget(Number(e.target.value))} /></label>
        <Table head={['Canal', 'ROAS', 'Costo por pedido', 'Sugerido']} rows={campaignStats(records, budget).map((r) => [r.channel, r.roas.toFixed(2), r.cpa == null ? 'Sin pedidos' : clp(r.cpa), clp(r.budget)])} />
      </Panel>
      <Panel title="Datos externos" description="Un registro por línea. Puedes pegar muchos desde una planilla">
        <select aria-label="Tipo de dato" className={field} value={kind} onChange={(e) => setKind(e.target.value as Kind)}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <label className="mt-2 block text-sm">Origen de los datos<input aria-label="Origen de los datos" maxLength={80} className={field} value={source} onChange={(e) => setSource(e.target.value)} /></label>
        <textarea aria-label="Registros" rows={3} className={`${field} my-2`} placeholder={FORMATS[kind].hint} value={text} onChange={(e) => setText(e.target.value)} />
        <Button size="sm" disabled={!text.trim()} onClick={() => void save()}>Guardar registros</Button>
        <ul className="mt-3 max-h-64 overflow-y-auto text-sm">{records.filter((r) => r.kind === kind).map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-2 border-t py-1">
            <span>{FORMATS[kind].fields.map((f) => r.data[f]).join('; ')} · {r.source || 'Importación manual'} · {new Date(r.created_at).toLocaleDateString('es-CL')}</span>
            <Button size="sm" variant="ghost" onClick={() => void call(`/api/seller/bmi/records?id=${r.id}`, { method: 'DELETE' })}>Borrar</Button>
          </li>
        ))}</ul>
      </Panel>
    </div>
  )
}
