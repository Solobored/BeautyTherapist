'use client'
import { use, useCallback, useEffect, useMemo, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Check, Clock } from 'lucide-react'
import { Navbar } from '@/components/navbar'
import { Footer } from '@/components/footer'
import { Button } from '@/components/ui/button'
import { bookingToken, notifyBookings, useLiveRefresh } from '@/hooks/use-bookings'
import { useCart } from '@/contexts/cart-context'
import { formatSlot, type Service, type Slot } from '@/lib/services'
import { cn, formatClp } from '@/lib/utils'

const santiagoDay = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date(Date.now() + offset * 86_400_000))

export default function ServicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const router = useRouter()
  const { setIsOpen } = useCart()
  const [service, setService] = useState<Service | null | undefined>(undefined)
  const [date, setDate] = useState('')
  const [slots, setSlots] = useState<Slot[] | null>(null)
  const [selected, setSelected] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const days = useMemo(() => Array.from({ length: 14 }, (_, i) => santiagoDay(i)), [])

  useEffect(() => {
    setDate(days[0])
    fetch(`/api/services?id=${id}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setService(d.services?.[0] ?? null))
      .catch(() => setService(null))
  }, [id, days])

  const loadSlots = useCallback(async () => {
    if (!date) return
    const res = await fetch(`/api/services?id=${id}&date=${date}`, { cache: 'no-store', headers: { 'x-booking-token': bookingToken() } })
    if (res.ok) setSlots((await res.json()).slots)
  }, [id, date])
  useLiveRefresh(loadSlots, 10_000)

  const current = slots?.find((s) => s.startsAt === selected)

  const reserve = async (payNow: boolean) => {
    if (!current || busy) return
    setBusy(true)
    setMessage('')
    try {
      if (current.state !== 'mine') {
        const res = await fetch('/api/appointments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-booking-token': bookingToken() },
          body: JSON.stringify({ serviceId: id, startsAt: selected }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          setSelected('')
          throw new Error(data.error || 'No se pudo reservar la hora.')
        }
      }
      notifyBookings()
      if (payNow) router.push('/checkout')
      else setIsOpen(true)
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'No se pudo reservar la hora.')
    } finally {
      await loadSlots()
      setBusy(false)
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <main className="flex-1 bg-background pb-24">
        {!service ? (
          <p className="p-8 text-center text-muted-foreground">
            {service === null ? <>Este servicio no está disponible. <Link href="/shop" className="text-accent">Ir a la tienda</Link></> : 'Cargando…'}
          </p>
        ) : (
          <div className="container mx-auto grid gap-6 px-4 py-4 lg:grid-cols-[1.4fr_1fr] lg:py-8">
            <section className="space-y-4">
              <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-muted">
                <Image src={service.imageUrl} alt={service.name} fill className="object-cover" sizes="(min-width: 1024px) 60vw, 100vw" priority />
              </div>
              <Link href={`/brands/${service.brandSlug}`} className="text-xs font-medium uppercase tracking-wide text-accent">{service.brand}</Link>
              <h1 className="font-serif text-2xl font-semibold md:text-3xl">{service.name}</h1>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 text-sm text-muted-foreground"><Clock className="size-4" />{service.durationMin} minutos</span>
                <span className="text-xl font-semibold">{formatClp(service.price)}</span>
              </div>
              <p className="whitespace-pre-line text-sm text-muted-foreground">{service.description}</p>
              {service.benefits && (
                <ul className="space-y-1 text-sm">
                  {service.benefits.split('\n').filter(Boolean).map((b) => (
                    <li key={b} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-accent" />{b}</li>
                  ))}
                </ul>
              )}
            </section>

            <section className="h-fit space-y-4 rounded-2xl border border-border/50 bg-card p-4 shadow-sm">
              <h2 className="font-serif text-lg font-semibold">1. Elige el día</h2>
              <div className="scrollbar-hide flex gap-2 overflow-x-auto">
                {days.map((d) => (
                  <button key={d} type="button" onClick={() => { setDate(d); setSelected(''); setSlots(null); setMessage('') }}
                    className={cn('w-16 shrink-0 rounded-xl border border-border py-2 text-center text-xs capitalize', d === date && 'border-accent bg-accent text-accent-foreground')}>
                    {new Intl.DateTimeFormat('es-CL', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${d}T12:00Z`))}
                    <span className="block text-base font-semibold">{Number(d.slice(8))}</span>
                    {new Intl.DateTimeFormat('es-CL', { month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T12:00Z`))}
                  </button>
                ))}
              </div>
              <h2 className="font-serif text-lg font-semibold">2. Elige la hora</h2>
              {slots === null ? <p className="text-sm text-muted-foreground">Cargando horas…</p> : slots.length === 0 ? (
                <p className="text-sm text-muted-foreground">No hay horas este día. Prueba otro.</p>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {slots.map((s) => (
                    <button key={s.startsAt} type="button" disabled={s.state === 'taken'} onClick={() => { setSelected(s.startsAt); setMessage('') }}
                      className={cn('rounded-xl border border-border py-2 text-sm', s.state === 'taken' && 'bg-muted text-muted-foreground line-through',
                        s.state === 'mine' && 'border-accent bg-accent/10', selected === s.startsAt && 'border-accent bg-accent text-accent-foreground')}>
                      {new Intl.DateTimeFormat('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Santiago' }).format(new Date(s.startsAt))}
                      {s.state === 'mine' && <span className="block text-[10px]">Tu reserva</span>}
                    </button>
                  ))}
                </div>
              )}
              {message && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{message}</p>}
              {current && <p className="text-sm font-medium capitalize">{formatSlot(current.startsAt)} · {service.durationMin} min</p>}
              <Button className="h-11 w-full rounded-full bg-accent text-accent-foreground hover:bg-accent/90" disabled={!current || busy} onClick={() => reserve(false)}>
                Agregar cita al carrito
              </Button>
              <Button variant="outline" className="h-11 w-full rounded-full" disabled={!current || busy} onClick={() => reserve(true)}>
                Reservar y pagar ahora
              </Button>
              <p className="text-xs text-muted-foreground">La hora queda guardada 15 minutos mientras pagas.</p>
            </section>
          </div>
        )}
      </main>
      <Footer />
    </div>
  )
}
