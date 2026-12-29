'use client'
import { useCallback, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useLiveRefresh } from '@/hooks/use-bookings'
import { formatSlot, type Service } from '@/lib/services'
import { cn, formatClp } from '@/lib/utils'

const EMPTY = { id: '', name: '', description: '', benefits: '', preparation: '', arriveBeforeMin: '10', price: '', durationMin: '60', imageUrl: '', isActive: true }
const SETTINGS = { address: '', allow_pickup: false, open_days: [1, 2, 3, 4, 5], open_time: '09:30', close_time: '18:00', break_start: '', break_end: '', blocked_dates: [] as string[] }
const DAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
type Appointment = { id: string; starts_at: string; status: string; price: number; services: { name: string } | null; orders: { buyer_name: string; buyer_phone: string | null; buyer_email: string } | null }

export function SellerServicesManager({ headers }: { headers: () => HeadersInit }) {
  const [tab, setTab] = useState<'agenda' | 'servicios' | 'horario'>('agenda')
  const [services, setServices] = useState<Service[]>([])
  const [appointments, setAppointments] = useState<Appointment[]>([])
  const [form, setForm] = useState(EMPTY)
  const [settings, setSettings] = useState(SETTINGS)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const known = useRef<Set<string> | null>(null)

  const load = useCallback(async () => {
    const res = await fetch('/api/seller/services', { cache: 'no-store', headers: headers() })
    if (!res.ok) return
    const data = await res.json()
    setServices(data.services)
    setAppointments(data.appointments)
    const ids: string[] = data.appointments.map((a: Appointment) => a.id)
    const fresh = known.current ? ids.filter((id) => !known.current!.has(id)).length : 0
    if (fresh) toast.success(fresh === 1 ? 'Tienes una cita nueva' : `Tienes ${fresh} citas nuevas`, { duration: 10_000 })
    known.current = new Set(ids)
    // No pisar lo que se está escribiendo
    if (data.settings && !dirty) {
      setSettings({ ...data.settings, break_start: data.settings.break_start ?? '', break_end: data.settings.break_end ?? '' })
    }
  }, [headers, dirty])
  useLiveRefresh(load, 15_000)

  const send = async (body: object, ok: string) => {
    setBusy(true)
    try {
      const res = await fetch('/api/seller/services', { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { toast.error(data.error || 'No se pudo guardar'); return false }
      toast.success(ok)
      await load()
      return true
    } finally { setBusy(false) }
  }

  const upload = async (file?: File) => {
    if (!file) return
    setBusy(true)
    const body = new FormData()
    body.append('file', file)
    body.append('folder', 'beauty-therapy/seller-products')
    const res = await fetch('/api/upload', { method: 'POST', headers: headers(), body })
    const data = await res.json().catch(() => ({}))
    if (res.ok && data.url) setForm((f) => ({ ...f, imageUrl: data.url }))
    else toast.error(data.error || 'No se pudo subir la foto')
    setBusy(false)
  }

  const set = (patch: Partial<typeof SETTINGS>) => { setDirty(true); setSettings((s) => ({ ...s, ...patch })) }
  const box = 'space-y-3 rounded-2xl border border-border/50 bg-card p-4'

  return (
    <div className="max-w-3xl space-y-4">
      {!settings.address && <p className="text-sm text-muted-foreground">Guarda primero tu horario: sin él no aparecen horas disponibles.</p>}
      <div className="grid grid-cols-3 gap-1 rounded-full bg-secondary p-1">
        {(['agenda', 'servicios', 'horario'] as const).map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)} className={cn('rounded-full py-2 text-sm font-medium capitalize', tab === t && 'bg-accent text-accent-foreground')}>{t}</button>
        ))}
      </div>

      {tab === 'agenda' && (
        <div className={box}>
          {appointments.length === 0 && <p className="text-sm text-muted-foreground">Aún no hay citas pagadas.</p>}
          {appointments.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 pb-3 text-sm">
              <div>
                <p className="font-semibold capitalize">{formatSlot(a.starts_at)} · {a.services?.name}</p>
                <p className="text-muted-foreground">{a.orders?.buyer_name} · {a.orders?.buyer_phone || a.orders?.buyer_email} · {formatClp(a.price)}</p>
                {a.status === 'conflict' && <p className="text-destructive">Pago tardío: la hora ya estaba tomada. Contacta a la persona.</p>}
                {a.status === 'done' && <p className="text-accent">Realizada</p>}
              </div>
              {a.status !== 'done' && (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => send({ action: 'appointment-status', id: a.id, status: 'done' }, 'Cita realizada')}>Realizada</Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => window.confirm('¿Cancelar la cita? El reembolso se hace aparte.') && send({ action: 'appointment-status', id: a.id, status: 'cancelled' }, 'Cita cancelada')}>Cancelar</Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === 'servicios' && (
        <>
          <form className={box} onSubmit={async (e) => { e.preventDefault(); if (await send({ action: 'save-service', service: { ...form, price: Number(form.price), durationMin: Number(form.durationMin), arriveBeforeMin: Number(form.arriveBeforeMin) } }, 'Servicio guardado')) setForm(EMPTY) }}>
            <h2 className="font-serif text-lg font-semibold">{form.id ? 'Editar servicio' : 'Nuevo servicio'}</h2>
            <Label htmlFor="s-img">Foto</Label>
            <Input id="s-img" type="file" accept="image/*" onChange={(e) => upload(e.target.files?.[0])} />
            {form.imageUrl && <p className="text-xs text-accent">Foto cargada</p>}
            <Label htmlFor="s-name">Nombre</Label>
            <Input id="s-name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <Label htmlFor="s-desc">Descripción</Label>
            <Textarea id="s-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            <Label htmlFor="s-ben">Beneficios (uno por línea)</Label>
            <Textarea id="s-ben" value={form.benefits} onChange={(e) => setForm({ ...form, benefits: e.target.value })} />
            <Label htmlFor="s-prep">Indicaciones antes de venir (van en el correo)</Label>
            <Textarea id="s-prep" value={form.preparation} onChange={(e) => setForm({ ...form, preparation: e.target.value })} />
            <Label htmlFor="s-arrive">Llegar antes (minutos)</Label>
            <Input id="s-arrive" type="number" min={0} max={120} value={form.arriveBeforeMin} onChange={(e) => setForm({ ...form, arriveBeforeMin: e.target.value })} />
            <div className="grid grid-cols-2 gap-3">
              <div><Label htmlFor="s-price">Precio (CLP)</Label><Input id="s-price" type="number" min={1} required value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></div>
              <div><Label htmlFor="s-dur">Duración (min)</Label><Input id="s-dur" type="number" min={10} max={480} required value={form.durationMin} onChange={(e) => setForm({ ...form, durationMin: e.target.value })} /></div>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />Visible en la tienda</label>
            <Button type="submit" disabled={busy} className="w-full">Guardar servicio</Button>
          </form>
          {services.map((s) => (
            <div key={s.id} className="flex items-center justify-between gap-2 rounded-2xl border border-border/50 bg-card p-4 text-sm">
              <div><p className="font-semibold">{s.name}</p><p className="text-muted-foreground">{formatClp(s.price)} · {s.durationMin} min{!s.isActive && ' · Oculto'}</p></div>
              <Button size="sm" variant="outline" onClick={() => setForm({ ...s, price: String(s.price), durationMin: String(s.durationMin), arriveBeforeMin: String(s.arriveBeforeMin), imageUrl: s.imageUrl.startsWith('https') ? s.imageUrl : '' })}>Editar</Button>
            </div>
          ))}
        </>
      )}

      {tab === 'horario' && (
        <form className={box} onSubmit={async (e) => { e.preventDefault(); if (await send({ action: 'save-settings', settings }, 'Horario guardado')) setDirty(false) }}>
          <Label>Días de atención</Label>
          <div className="grid grid-cols-7 gap-1">
            {DAYS.map((d, i) => (
              <button key={d} type="button" onClick={() => set({ open_days: settings.open_days.includes(i) ? settings.open_days.filter((x) => x !== i) : [...settings.open_days, i] })}
                className={cn('rounded-lg border border-border py-2 text-xs', settings.open_days.includes(i) && 'bg-accent text-accent-foreground')}>{d}</button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            {([['open_time', 'Abre'], ['close_time', 'Cierra'], ['break_start', 'Colación desde'], ['break_end', 'Colación hasta']] as const).map(([key, label]) => (
              <div key={key}><Label htmlFor={key}>{label}</Label><Input id={key} type="time" value={settings[key].slice(0, 5)} onChange={(e) => set({ [key]: e.target.value })} /></div>
            ))}
          </div>
          <Label htmlFor="blocked">Bloquear un día</Label>
          <Input id="blocked" type="date" value="" onChange={(e) => e.target.value && set({ blocked_dates: Array.from(new Set([...settings.blocked_dates, e.target.value])) })} />
          <div className="flex flex-wrap gap-2">
            {settings.blocked_dates.map((d) => (
              <button key={d} type="button" className="rounded-full border border-border px-3 py-1 text-xs" onClick={() => set({ blocked_dates: settings.blocked_dates.filter((x) => x !== d) })}>{d} ✕</button>
            ))}
          </div>
          <Label htmlFor="address">Dirección del local</Label>
          <Input id="address" value={settings.address} onChange={(e) => set({ address: e.target.value })} />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={settings.allow_pickup} onChange={(e) => set({ allow_pickup: e.target.checked })} />Permitir retiro de productos en tienda</label>
          <Button type="submit" disabled={busy} className="w-full">Guardar horario</Button>
        </form>
      )}
    </div>
  )
}
