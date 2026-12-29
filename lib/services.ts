export type Service = {
  id: string
  name: string
  description: string
  benefits: string
  preparation: string
  arriveBeforeMin: number
  price: number
  durationMin: number
  imageUrl: string
  isActive: boolean
  brandId: string
  brand: string
  brandSlug: string
}

export type Booking = {
  id: string
  serviceId: string
  name: string
  brand: string
  brandId: string
  imageUrl: string
  price: number
  durationMin: number
  startsAt: string
  holdExpiresAt: string
}

export type Slot = { startsAt: string; state: 'free' | 'taken' | 'mine' }

export const SERVICE_SELECT =
  'id, name, description, benefits, preparation, arrive_before_min, price, duration_min, image_url, is_active, brand_id, brands(brand_name, brand_slug)'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toService(row: any): Service {
  const brand = Array.isArray(row.brands) ? row.brands[0] : row.brands
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    benefits: row.benefits,
    preparation: row.preparation ?? '',
    arriveBeforeMin: row.arrive_before_min ?? 10,
    price: row.price,
    durationMin: row.duration_min,
    imageUrl: row.image_url || '/placeholder.svg',
    isActive: row.is_active,
    brandId: row.brand_id,
    brand: brand?.brand_name ?? '',
    brandSlug: brand?.brand_slug ?? '',
  }
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function formatSlot(iso: string) {
  return new Intl.DateTimeFormat('es-CL', {
    timeZone: 'America/Santiago', weekday: 'short', day: 'numeric', month: 'short',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(iso))
}
