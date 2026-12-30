'use client'
import { useCallback, useEffect, useState } from 'react'
import type { Booking, Service } from '@/lib/services'

const EVENT = 'bt-bookings-changed'
let bookingsRequest: Promise<Booking[]> | null = null
let bookingsCache: { at: number; bookings: Booking[] } | null = null

async function loadBookings(): Promise<Booking[]> {
  if (bookingsCache && Date.now() - bookingsCache.at < 1_000) return bookingsCache.bookings
  if (bookingsRequest) return bookingsRequest

  bookingsRequest = (async () => {
    const res = await fetch('/api/appointments', {
      cache: 'no-store',
      headers: { 'x-booking-token': bookingToken() },
    })
    if (!res.ok) throw new Error('No se pudieron cargar las citas.')
    const bookings = (await res.json()).bookings ?? []
    bookingsCache = { at: Date.now(), bookings }
    return bookings
  })()

  try {
    return await bookingsRequest
  } finally {
    bookingsRequest = null
  }
}

export function bookingToken() {
  let token = localStorage.getItem('bt-booking-token')
  if (!token) {
    token = crypto.randomUUID()
    localStorage.setItem('bt-booking-token', token)
  }
  return token
}

export const notifyBookings = () => {
  bookingsCache = null
  window.dispatchEvent(new Event(EVENT))
}

/** Vuelve a consultar al regresar con "atrás", al volver a la pestaña y cada cierto tiempo. */
export function useLiveRefresh(refresh: () => void, everyMs = 15_000) {
  useEffect(() => {
    refresh()
    const onVisible = () => { if (document.visibilityState === 'visible') refresh() }
    const timer = window.setInterval(onVisible, everyMs)
    window.addEventListener('pageshow', refresh)
    window.addEventListener('focus', refresh)
    window.addEventListener(EVENT, refresh)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('pageshow', refresh)
      window.removeEventListener('focus', refresh)
      window.removeEventListener(EVENT, refresh)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refresh, everyMs])
}

/** Las citas del carrito viven en el servidor: nunca quedan desfasadas. */
export function useBookings() {
  const [bookings, setBookings] = useState<Booking[]>([])
  const [loaded, setLoaded] = useState(false)
  const refresh = useCallback(async () => {
    try {
      setBookings(await loadBookings())
    } catch { /* sin conexión: se mantiene lo último */ } finally { setLoaded(true) }
  }, [])
  useLiveRefresh(refresh)
  const removeBooking = async (id: string) => {
    await fetch(`/api/appointments?id=${id}`, { method: 'DELETE', headers: { 'x-booking-token': bookingToken() } })
    notifyBookings()
  }
  const total = bookings.reduce((sum, b) => sum + b.price, 0)
  return { bookings, total, loaded, removeBooking }
}

export function useServices() {
  const [services, setServices] = useState<Service[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    fetch('/api/services', { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error('No se pudieron cargar los servicios.')
        const data = await res.json()
        setServices(data?.services ?? [])
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'No se pudieron cargar los servicios.'))
      .finally(() => setLoading(false))
  }, [])
  return { services, loading, error }
}
