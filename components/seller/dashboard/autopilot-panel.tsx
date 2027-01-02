'use client'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { sellerApiHeaders } from '@/hooks/use-seller-products'
import { Panel } from './ui'

type Seller = { email: string; brandName: string }
const TABS: [string, string[]][] = [['Para empezar', []], ['Ventas', ['Ventas', 'Servicios']], ['Precios', ['Precios', 'Competencia']], ['Inventario', ['Inventario']],
  ['Clientes', ['Clientes']], ['Web', ['Conversión']], ['Marketing', ['Marketing', 'Publicidad']], ['Mercado', ['Mercado']], ['Costos', []], ['Historial', []]]
const OUTCOME: Record<string, string> = { worked: 'Funcionó', not_worked: 'No funcionó', inconclusive: 'Sin conclusión' }
const EVENT: Record<string, string> = { created: 'Detectada', accepted: 'Aceptada', rejected: 'Rechazada', postponed: 'Pospuesta', measured: 'Medida', done: 'Realizada', source_failed: 'Fuente no disponible' }
const open = (a: any) => a.active && (a.status === 'new' || (a.status === 'postponed' && Date.parse(a.review_at) <= Date.now()))
const unread = (a: any) => !a.seen && (a.active || a.outcome)

function useActions({ email, brandName }: Seller) {
  const [data, setData] = useState<any>(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/seller/bmi/actions', { headers: sellerApiHeaders({ email, brandName }), cache: 'no-store' })
      const json = await res.json().catch(() => ({}))
      if (res.ok) setData(json)
      setError(res.ok ? '' : json.error || 'No se pudo cargar.')
    } catch { setError('No se pudo conectar con el análisis. Intenta nuevamente.') }
  }, [email, brandName])
  useEffect(() => { void load(); const t = setInterval(load, 300_000); return () => clearInterval(t) }, [load])
  const send = async (body: object): Promise<boolean> => {
    try {
      const res = await fetch('/api/seller/bmi/actions', { method: 'POST', headers: { ...sellerApiHeaders({ email, brandName }), 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { toast.error(json.error || 'Error'); return false }
      if (json.message) toast.success(json.message)
      await load()
      return true
    } catch { toast.error('No se pudo conectar con el análisis.'); return false }
  }
  return { data, error, send }
}

export function BmiBell({ seller, onOpen }: { seller: Seller; onOpen: () => void }) {
  const { data } = useActions(seller)
  const n = data?.actions.filter(unread).length ?? 0
  return n ? <button onClick={onOpen} className="mb-4 w-full rounded-lg border bg-card p-3 text-left text-sm font-medium">🔔 {n} notificaciones nuevas del negocio. Ver acciones</button> : null
}

const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`
const input = 'w-28 rounded-lg border bg-background p-2 text-sm'

function Facts({ f }: { f: any }) {
  if (!f) return <p>Basado en los datos generales de tu tienda.</p>
  return <ul className="my-1">
    <li>Ventas: {f.units} unidades en 30 días ({f.previous} en los 30 anteriores)</li>
    <li>Visitas: {f.views} · Stock: {f.stock}</li>
    <li>Precio: {clp(f.price)} · Costo: {f.cost == null ? 'sin registrar' : clp(f.cost)} · Margen: {f.margin == null ? 'sin calcular' : clp(f.margin)}</li>
    {f.rivals.map((r: any, i: number) => <li key={i}>{r.url?.startsWith('https://') ? <a className="underline" href={r.url} target="_blank" rel="noreferrer">{r.name}</a> : r.name}: {clp(r.price)}</li>)}
  </ul>
}

function Costs({ data, seller, run }: { data: any; seller: Seller; run: (body: object) => Promise<boolean> }) {
  const [costs, setCosts] = useState<Record<string, string>>({})
  const [v, setV] = useState({ tax: String(Math.round(data.vars.tax * 100)), fee: String(Math.round(data.vars.feeRate * 1000) / 10), transport: String(data.vars.transport), budget: data.vars.autoBudget ? '' : String(data.vars.budget) })
  const save = async () => {
    if (Object.keys(costs).length) {
      const res = await fetch('/api/seller/finance/costs', { method: 'PUT', headers: { ...sellerApiHeaders(seller), 'Content-Type': 'application/json' }, body: JSON.stringify({ costs }) })
      if (!res.ok) return void toast.error('No se guardaron los costos.')
      setCosts({})
    }
    if (await run({ op: 'vars', ...v })) toast.success('Guardado')
  }
  const field = (key: keyof typeof v, label: string, hint?: string) => <label className="flex items-center justify-between gap-2">{label}
    <input className={input} inputMode="numeric" placeholder={hint} value={v[key]} onChange={(e) => setV({ ...v, [key]: e.target.value })} /></label>
  return <Panel title="Costos variables" description="Cámbialos cuando varíen">
    <div className="space-y-2 text-sm">
      {field('tax', 'IVA (%)')}{field('fee', 'Comisión de pago (%)')}{field('transport', 'Transporte por unidad')}{field('budget', 'Publicidad al mes', `Auto: ${clp(data.vars.budget)}`)}
      <p className="font-semibold">Costo por producto</p>
      {data.facts.map((f: any) => <label key={f.id} className="flex items-center justify-between gap-2"><span className="min-w-0 truncate">{f.name}</span>
        <input className={input} inputMode="numeric" value={costs[f.id] ?? f.cost ?? ''} onChange={(e) => setCosts({ ...costs, [f.id]: e.target.value })} /></label>)}
      <Button size="sm" onClick={() => void save()}>Guardar</Button>
    </div>
  </Panel>
}

export function AutopilotPanel({ seller }: { seller: Seller }) {
  const { data, error, send } = useActions(seller)
  const [tab, setTab] = useState('Para empezar')
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  if (!data) return <p className="text-sm text-muted-foreground">{error || 'Analizando tu tienda…'}</p>
  const run = async (body: object): Promise<boolean> => { setBusy(true); try { return await send(body) } finally { setBusy(false) } }
  const areas = TABS.find((t) => t[0] === tab)![1]
  const inTab = (a: any) => !areas.length || areas.includes(a.area)
  const reach = (a: any) => (['Marketing', 'Publicidad', 'Ventas'].includes(a.area) ? 0 : 1)
  const pending = data.actions.filter((a: any) => open(a) && inTab(a)).sort((a: any, b: any) => reach(a) - reach(b) || a.priority - b.priority)
  const tracked = data.actions.filter((a: any) => ['accepted', 'closed', 'rejected', 'postponed'].includes(a.status))
  return (
    <div className="space-y-4">
      <div className="flex gap-2 overflow-x-auto pb-1">{TABS.map(([name, list]) => {
        const n = name === 'Historial' || name === 'Costos' ? 0 : data.actions.filter((a: any) => open(a) && (!list.length || list.includes(a.area))).length
        return <Button key={name} size="sm" variant={tab === name ? 'default' : 'outline'} onClick={() => setTab(name)}>{name}{n ? ` (${n})` : ''}</Button>
      })}</div>

      {tab === 'Costos' ? <Costs data={data} seller={seller} run={run} /> : tab === 'Historial' ? (
        <Panel title="Historial y resultados" description="Lo que aceptaste, rechazaste o pospusiste">
          <ul className="divide-y text-sm">{tracked.map((a: any) => <li key={a.rec_key} className="space-y-1 py-2">
            <p className="font-semibold">{a.action}</p>
            <p>{a.status === 'rejected' ? 'Rechazada' : a.status === 'postponed' ? 'Pospuesta' : !a.done_at ? 'Aceptada, pendiente de realizar'
              : !a.outcome ? 'Realizada. Primera medición a los 7 días' : a.outcome === 'not_worked' ? `Sin resultados a los ${a.result.days} días` : `${OUTCOME[a.outcome]} a los ${a.result.days} días`}</p>
            {a.status === 'accepted' && !a.done_at && <Button size="sm" disabled={busy} onClick={() => void run({ op: 'done', key: a.rec_key })}>Ya la realicé</Button>}
            {data.log.filter((l: any) => l.rec_key === a.rec_key && l.event !== 'created').map((l: any) => <p key={l.id} className="text-muted-foreground">
              {new Date(l.created_at).toLocaleDateString('es-CL')} · {EVENT[l.event]}{l.detail?.days ? ` (${l.detail.days} días): ${l.detail.before.units} → ${l.detail.after.units} unidades, ${OUTCOME[l.detail.outcome]}` : ''}</p>)}
          </li>)}</ul>
        </Panel>
      ) : (
        <Panel title={data.stage === 'first_sales' ? 'Oportunidades para tus primeras ventas' : 'Qué puedes implementar'}
          description={data.stage === 'first_sales'
            ? `${data.launchSummary.activeProducts} productos disponibles · ${data.launchSummary.visits} sesiones medidas con consentimiento · ${pending.length} oportunidades`
            : `${pending.length} acciones`}>
          {data.stage === 'first_sales' && <div className="mb-3 rounded-lg bg-muted/50 p-3 text-sm">
            <p className="font-medium">Tu tienda está en etapa de lanzamiento.</p>
            <p className="mt-1 text-muted-foreground">Como aún no hay compras completadas ni servicios realizados registrados, el BMI compara tu catálogo, margen y despacho con señales observadas en Chile. Cada oportunidad muestra su fuente y fecha; una búsqueda en alza no se presenta como una venta.</p>
          </div>}
          {pending.length === 0 && <p className="text-sm text-muted-foreground">No hay acciones en esta sección por ahora.</p>}
          <ul className="divide-y">{pending.map((a: any) => (
            <li key={a.rec_key} className="space-y-2 py-3">
              <p className="text-xs text-muted-foreground">{a.seen ? '' : '● Nueva · '}{a.priority === 1 ? 'Urgente' : a.priority === 2 ? 'Importante' : 'Oportunidad'} · {a.area}</p>
              <p className="break-words font-semibold">{a.action}</p>
              <details className="text-sm text-muted-foreground"><summary>Ver detalle: por qué</summary>
                <p className="mt-1"><b>{a.title}</b></p><p className="break-words">{a.evidence}</p>
                <Facts f={data.facts.find((f: any) => f.id === a.product_id)} />
                <p>Cuando la realices, se mide a los 7, 30, 90 y 365 días.</p>
              </details>
              <div className="flex gap-2">{[['accepted', 'Aceptar'], ['postponed', 'Posponer'], ['rejected', 'Rechazar']].map(([status, label]) => <Button key={status} size="sm" variant={status === 'accepted' ? 'default' : 'outline'} disabled={busy} onClick={() => void run({ op: 'decide', key: a.rec_key, status })}>{label}</Button>)}</div>
            </li>))}</ul>
          {data.actions.some(unread) && <Button size="sm" variant="ghost" onClick={() => void send({ op: 'seen' })}>Marcar todo como leído</Button>}
        </Panel>
      )}

      {tab === 'Precios' && (
        <Panel title="Tiendas competidoras" description="Pega el enlace de una tienda o producto. La búsqueda es automática.">
          <div className="flex gap-2">
            <input value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Enlace" placeholder="https://tienda.cl" className="min-w-0 flex-1 rounded-lg border bg-background p-2 text-sm" />
            <Button size="sm" disabled={busy || !url.trim()} onClick={async () => { await run({ op: 'site', url: url.trim() }); setUrl('') }}>{busy ? 'Buscando…' : 'Buscar'}</Button>
          </div>
          <ul className="mt-2 text-sm">{data.sites.map((s: string) => <li key={s} className="flex justify-between">{s}<button className="underline" onClick={() => void send({ op: 'unsite', url: s })}>Quitar</button></li>)}</ul>
        </Panel>
      )}
      {tab === 'Clientes' && <Panel title="Segmentos (calculados solos)"><p className="text-sm">{Object.entries(data.segments).map(([k, v]) => `${k}: ${v}`).join(' · ')}</p></Panel>}
      {tab === 'Mercado' && <Panel title="Señales observadas en Chile" description="Búsquedas, destacados de Mercado Libre y precios públicos; cada señal conserva su fuente y fecha.">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">Una tendencia de búsqueda muestra interés. Un producto destacado es una señal de ventas del marketplace; ninguna garantiza ventas en tu tienda.</p>
          <Button size="sm" disabled={busy} onClick={() => void run({ op: 'run' })}>{busy ? 'Consultando fuentes…' : 'Actualizar datos del mercado'}</Button>
        </div>
        {data.market.sourceStatus && <p className="mb-3 text-xs text-muted-foreground">
          Fuentes: Google Trends {data.market.sourceStatus.googleTrends === 'available' ? 'consultado' : 'sin respuesta'} ·
          Mercado Libre búsquedas {data.market.sourceStatus.mercadoLibreSearch === 'available' ? 'consultado' : data.market.sourceStatus.mercadoLibreSearch === 'not_connected' ? 'sin acceso vinculado' : 'sin respuesta'} ·
          destacados/ventas {data.market.sourceStatus.marketplaceSales === 'available' ? 'consultados' : data.market.sourceStatus.marketplaceSales === 'not_connected' ? 'sin acceso vinculado' : 'sin respuesta'}
        </p>}
        {!data.market.signals.length ? <p className="text-sm text-muted-foreground">Aún no hay señales guardadas. Actualiza las fuentes; el sistema mostrará solo los datos públicos que logre verificar.</p> : (
          <ul className="divide-y">{data.market.signals.map((s: any, i: number) => <li key={`${s.source}-${s.signal}-${s.keyword}-${i}`} className="space-y-1 py-2 text-sm">
            <div className="flex flex-wrap items-center gap-x-2"><b>{s.keyword}</b><span className="text-xs text-muted-foreground">{s.source}</span>
              {s.rank != null && <span className="text-xs text-muted-foreground">#{s.rank}</span>}</div>
            <p className="text-muted-foreground">{s.signal === 'marketplace_bestseller' ? `Destacado entre los más vendidos${s.soldQuantity > 0 ? ` · ${Number(s.soldQuantity).toLocaleString('es-CL')} ventas aprox. reportadas` : ''}${s.price > 0 ? ` · ${clp(s.price)}` : ''}`
              : s.signal === 'marketplace_search' ? 'Término entre las búsquedas populares del marketplace'
                : `Búsqueda en alza${s.approxTraffic ? ` · tráfico aproximado ${s.approxTraffic}` : ''}; no equivale a ventas`}
              {' · '}{new Date(s.createdAt).toLocaleDateString('es-CL')}</p>
            {typeof s.url === 'string' && s.url.startsWith('https://') && <a className="text-xs underline" href={s.url} target="_blank" rel="noreferrer">Ver fuente</a>}
          </li>)}</ul>
        )}
        {!data.market.hasMarketplaceSales && <p className="mt-3 text-xs text-muted-foreground">No hay datos verificados de productos más vendidos disponibles todavía. Las recomendaciones de búsqueda no se presentan como prueba de ventas.</p>}
      </Panel>}
      {tab === 'Web' && (
        <Panel title="Tráfico de 30 días" description={`${data.traffic.sessions} sesiones y ${data.traffic.views} páginas vistas`}>
          <ul className="break-all text-sm">{data.traffic.pages.map((p: any) => <li key={p.path}>{p.path}: {p.views}</li>)}
            {data.traffic.sources.map((s: any) => <li key={s.source}>Desde {s.source}: {s.sessions} sesiones, {s.checkouts} llegaron a pagar</li>)}</ul>
        </Panel>
      )}
    </div>
  )
}
