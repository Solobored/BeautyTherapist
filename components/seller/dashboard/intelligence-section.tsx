'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { sellerApiHeaders } from '@/hooks/use-seller-products'
import { analyze, unitsSold, type BmiProduct, type WebStats } from '@/lib/bmi/engine'
import { analyzeExternal, analyzeServices, type BmiAppointment, type BmiRecord, type BmiService } from '@/lib/bmi/modules'
import { BmiModulesPanel } from './bmi-modules-panel'
import { EmptyNote, Panel } from './ui'
import type { SellerFinance } from './use-seller-finance'

type Status = 'accepted' | 'rejected' | 'postponed'
type Decision = { rec_key: string; status: Status; baseline_units: number; decided_at: string }
type DecisionEvent = Decision & { id: number }
const PRIORITY = { 1: 'Urgente', 2: 'Importante', 3: 'Oportunidad' }
const STATUS_LABEL: Record<Status, string> = { accepted: 'Aceptada', rejected: 'Rechazada', postponed: 'Pospuesta' }
const WEEK = 7 * 86_400_000
const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`

export function IntelligenceSection({ fin, products, seller }: {
  fin: SellerFinance; products: BmiProduct[]; seller: { email: string; brandName: string }
}) {
  const [web, setWeb] = useState<WebStats>({})
  const [decisions, setDecisions] = useState<Decision[]>([])
  const [history, setHistory] = useState<DecisionEvent[]>([])
  const [records, setRecords] = useState<BmiRecord[]>([])
  const [services, setServices] = useState<BmiService[]>([])
  const [appointments, setAppointments] = useState<BmiAppointment[]>([])
  const [error, setError] = useState<string | null>(null)
  const { email, brandName } = seller

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/seller/bmi', { headers: sellerApiHeaders({ email, brandName }), cache: 'no-store' })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error)
      const extra = await fetch('/api/seller/bmi/records', { headers: sellerApiHeaders({ email, brandName }), cache: 'no-store' })
      const more = await extra.json()
      if (!extra.ok) throw new Error(more.error)
      setRecords(more.records); setWeb(json.web); setDecisions(json.decisions)
      setHistory(json.history ?? [])
      setServices(json.services ?? []); setAppointments(json.appointments ?? []); setError(null)
    } catch (e) { setError(e instanceof Error ? e.message : 'Error') }
  }, [email, brandName])
  useEffect(() => { void load() }, [load])

  const recs = useMemo(
    () => [...analyze(fin.orders, products, fin.productCosts, web, fin.paymentFeeRate), ...analyzeExternal(fin.orders, products, web, records), ...analyzeServices(services, appointments)]
      .sort((a, b) => a.priority - b.priority),
    [fin.orders, fin.productCosts, fin.paymentFeeRate, products, web, records, services, appointments],
  )
  const byKey = new Map(decisions.map((d) => [d.rec_key, d]))
  // Pospuestas reaparecen a los 7 días.
  const pending = recs.filter((r) => {
    const d = byKey.get(r.key)
    return !d || (d.status === 'postponed' && Date.now() - Date.parse(d.decided_at) > WEEK)
  })
  const accepted = decisions.filter((d) => d.status === 'accepted')
  const recent = unitsSold(fin.orders, Date.now() - 30 * 86_400_000, Date.now() + 1)

  const decide = async (key: string, status: Status, productId?: string) => {
    const res = await fetch('/api/seller/bmi', {
      method: 'POST', headers: { ...sellerApiHeaders(seller), 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, status, baseline: productId ? recent[productId] ?? 0 : 0 }),
    })
    if (!res.ok) return void toast.error('No se pudo guardar la decisión')
    await load()
  }

  if (fin.loading) return <EmptyNote>Analizando tu tienda…</EmptyNote>

  return (
    <div className="space-y-4">
      {error && <p role="alert" className="text-sm text-rose-600">No se cargaron las visitas ni tus decisiones: {error}</p>}
      <Panel title="Recomendaciones" description={`${pending.length} pendientes, según los últimos 30 a 90 días`}>
        {pending.length === 0 ? <EmptyNote>No hay recomendaciones pendientes.</EmptyNote> : (
          <ul className="divide-y">
            {pending.map((r) => (
              <li key={r.key} className="space-y-1.5 py-4 first:pt-0">
                <p className={r.priority === 1 ? 'text-xs font-semibold text-rose-600' : 'text-xs text-muted-foreground'}>{PRIORITY[r.priority]} en {r.area.toLowerCase()}</p>
                <h3 className="font-semibold text-foreground">{r.title}</h3>
                <p className="text-sm text-muted-foreground">{r.evidence}</p>
                <p className="text-sm text-foreground">{r.action}</p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button size="sm" onClick={() => void decide(r.key, 'accepted', r.productId)}>Aceptar</Button>
                  <Button size="sm" variant="outline" onClick={() => void decide(r.key, 'postponed')}>Posponer</Button>
                  <Button size="sm" variant="ghost" onClick={() => void decide(r.key, 'rejected')}>Rechazar</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {services.length > 0 && (
        <Panel title="Servicios y citas" description="Citas confirmadas de los últimos 90 días; incluye realizadas y próximas">
          <ul className="divide-y text-sm">
            {services.map((service) => {
              const rows = appointments.filter((a) => a.service_id === service.id)
              const recentRows = rows.filter((a) => Date.parse(a.starts_at) >= Date.now() - 30 * 86_400_000 && Date.parse(a.starts_at) <= Date.now())
              return <li key={service.id} className="flex justify-between gap-3 py-2"><span className="truncate">{service.name}</span><span className="shrink-0 tabular-nums">{recentRows.length} citas · {clp(recentRows.reduce((sum, a) => sum + Number(a.price || 0), 0))}</span></li>
            })}
          </ul>
        </Panel>
      )}
      {accepted.length > 0 && (
        <Panel title="Seguimiento" description="Unidades vendidas en 30 días: al aceptar y ahora">
          <ul className="space-y-2 text-sm">
            {accepted.map((d) => {
              const id = d.rec_key.split(':')[1]
              const p = products.find((x) => x.id === id)
              return p ? <li key={d.rec_key} className="flex justify-between gap-3"><span className="truncate">{p.nameEs || p.name}</span><span className="tabular-nums">{d.baseline_units} → {recent[id] ?? 0}</span></li> : null
            })}
          </ul>
        </Panel>
      )}
      {history.length > 0 && (
        <Panel title="Historial de decisiones" description="Las decisiones quedan guardadas para revisar qué cambió después">
          <ul className="divide-y text-sm">
            {history.slice(0, 20).map((event) => (
              <li key={event.id} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2">
                <span className="min-w-0 flex-1 truncate">{STATUS_LABEL[event.status]} · {event.rec_key}</span>
                <span className="text-muted-foreground">Base: {event.baseline_units} · {new Date(event.decided_at).toLocaleDateString('es-CL')}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <BmiModulesPanel fin={fin} products={products} web={web} records={records} seller={seller} reload={load} />
    </div>
  )
}
