'use client'

import { Suspense, useState, useEffect, useMemo, useCallback, useRef } from 'react'
import dynamic from 'next/dynamic'
import Image from 'next/image'
import { ChevronRight, Ticket, Check, X, Copy } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Navbar } from '@/components/navbar'
import { Footer } from '@/components/footer'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useLanguage } from '@/contexts/language-context'
import { useCart } from '@/contexts/cart-context'
import { useAuth } from '@/contexts/auth-context'
import Link from 'next/link'
import { formatClp } from '@/lib/utils'
import { getBuyerOrderAccessToken, saveBuyerOrderAccessToken } from '@/lib/order-access-client'
import { useBookings, bookingToken } from '@/hooks/use-bookings'
import { formatSlot } from '@/lib/services'
import type { MapPinValue } from '@/components/checkout/AddressMapPicker'
import { CHILE_SHIPPING_REGIONS } from '@/lib/chile-shipping'
import { validateCommuneInRegion, getRegionForCommune, normalizeRegionCode, CHILE_REGIONS_COMMUNES } from '@/lib/chile-regions-communes'
import { LATIN_AMERICA_COUNTRIES, getCountryByName } from '@/lib/latin-america-data'
import { getBmiVisitor, trackBmi } from '@/lib/bmi/track'

const AddressMapPicker = dynamic(
  () => import('@/components/checkout/AddressMapPicker').then((m) => m.AddressMapPicker),
  {
    ssr: false,
    loading: () => (
      <div className="h-[240px] rounded-xl border border-dashed border-border flex items-center justify-center text-sm text-muted-foreground">
        Cargando mapa…
      </div>
    ),
  }
)

const INTERNATIONAL_CLP = Number(process.env.NEXT_PUBLIC_SHIPPING_INTERNATIONAL_CLP ?? '25000')

function normCountry(s: string) {
  return s.trim().toLowerCase()
}

function shippingKindForCountry(country: string): 'national' | 'international' {
  return ['chile', 'cl', 'republic of chile', 'república de chile'].includes(normCountry(country))
    ? 'national'
    : 'international'
}

type CheckoutCoupon = {
  id: string
  code: string
  title: string
  type: 'percentage' | 'fixed' | 'free_shipping'
  value: number
  brandName: string | null
}

function CheckoutContent() {
  const { t } = useLanguage()
  const { items, subtotal, clearCart, addItem } = useCart()
  const { bookings, total: servicesTotal, loaded: bookingsLoaded, removeBooking } = useBookings()
  const bmiProductIds = useMemo(() => [...new Set(items.map((item) => item.id))].join(','), [items])
  useEffect(() => {
    bmiProductIds.split(',').filter(Boolean).forEach((id) => trackBmi(id, 'checkout'))
  }, [bmiProductIds])
  const [stepIndex, setStepIndex] = useState(0)
  const [pickup, setPickup] = useState<{ address: string } | null>(null)
  const [geoKey, setGeoKey] = useState(0)
  const firstProductId = items[0]?.id
  useEffect(() => {
    if (!firstProductId) return
    fetch(`/api/services?pickupFor=${firstProductId}`)
      .then((r) => r.json())
      .then((d) => setPickup(d.pickup))
      .catch(() => setPickup(null))
  }, [firstProductId])
  // Un carrito solo con citas salta Ubicación y Envío
  const onlyServices = items.length === 0
  const steps = onlyServices ? ['datos', 'pago'] : ['datos', 'ubicacion', 'envio', 'pago']
  const step = steps[Math.min(stepIndex, steps.length - 1)]
  const { user, isAuthenticated, userType } = useAuth()
  const searchParams = useSearchParams()
  const submitLock = useRef(false)
  const handledReturnRef = useRef<string | null>(null)
  const sharedSessionLoadedRef = useRef(false)
  
  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    phone: '',
    address: '',
    city: '',
    state: '',
    zip: '',
    country: 'Chile',
    shippingKind: 'national' as 'national' | 'international',
    chileRegionCode: '',
    chileDeliveryChannel: 'domicilio' as 'domicilio' | 'punto',
    createAccount: false
  })
  
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [couponCode, setCouponCode] = useState('')
  const [appliedCoupon, setAppliedCoupon] = useState<CheckoutCoupon | null>(null)
  const [couponError, setCouponError] = useState('')
  const [couponBusy, setCouponBusy] = useState(false)
  const [selectedAddressId, setSelectedAddressId] = useState<string>('')
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [chileQuoteClp, setChileQuoteClp] = useState<number | null>(null)
  const [chileQuoteLoading, setChileQuoteLoading] = useState(false)
  const [chileQuoteNote, setChileQuoteNote] = useState<string | null>(null)
  const [chileQuoteDetail, setChileQuoteDetail] = useState<{
    totalGrams?: number
    parcelLabel?: string
    eta?: string
    regionLabel?: string | null
    shipmentCount?: number
    breakdown?: Array<{
      key: string
      carrier: 'blue_express' | 'chile_express' | 'custom'
      label: string
      shippingClp: number
      eta?: string | null
      notes?: string | null
      parcelLabel?: string
      totalGrams?: number
      itemCount: number
    }>
  } | null>(null)
  const [mapPin, setMapPin] = useState<MapPinValue | null>(null)
  const [availableCommunes, setAvailableCommunes] = useState<string[]>([])
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [shareMessage, setShareMessage] = useState<string | null>(null)
  const [shareBusy, setShareBusy] = useState(false)
  
  // Pre-fill form with user data if logged in as buyer
  useEffect(() => {
    if (isAuthenticated && userType === 'buyer' && user?.type === 'buyer') {
      setFormData(prev => ({
        ...prev,
        fullName: user.fullName,
        email: user.email,
        phone: user.phone || ''
      }))
      
      // Set default address
      const defaultAddress = user.addresses.find(a => a.isDefault)
      if (defaultAddress) {
        setSelectedAddressId(defaultAddress.id)
        setFormData(prev => ({
          ...prev,
          fullName: defaultAddress.fullName,
          phone: defaultAddress.phone,
          address: defaultAddress.street,
          city: defaultAddress.city,
          state: defaultAddress.state,
          zip: defaultAddress.zipCode,
          country: defaultAddress.country,
          shippingKind: shippingKindForCountry(defaultAddress.country),
        }))
      }
    }
  }, [isAuthenticated, userType, user])

  useEffect(() => {
    if (sharedSessionLoadedRef.current) return

    const sessionToken = searchParams.get('session')
    const sharedSessionParam = searchParams.get('checkoutSession')
    
    if (!sessionToken && !sharedSessionParam) return

    sharedSessionLoadedRef.current = true

    const loadSessionData = (decoded: {
      fullName?: string
      email?: string
      phone?: string
      address?: string
      city?: string
      state?: string
      zip?: string
      country?: string
      shippingKind?: 'national' | 'international'
      chileRegionCode?: string
      chileDeliveryChannel?: 'domicilio' | 'punto'
      mapPin?: { lat: number; lng: number } | null
      couponCode?: string | null
      items?: Array<{ id: string; name: string; nameEs?: string; brand?: string; price: number; image: string; quantity: number }>
    }) => {
      setFormData((prev) => {
        const country = typeof decoded.country === 'string' ? decoded.country : prev.country
        return {
          ...prev,
          fullName: decoded.fullName ?? prev.fullName,
          email: decoded.email ?? prev.email,
          phone: decoded.phone ?? prev.phone,
          address: decoded.address ?? prev.address,
          city: decoded.city ?? prev.city,
          state: decoded.state ?? prev.state,
          zip: decoded.zip ?? prev.zip,
          country,
          shippingKind: shippingKindForCountry(country),
          chileRegionCode: decoded.chileRegionCode ?? prev.chileRegionCode,
          chileDeliveryChannel: decoded.chileDeliveryChannel ?? prev.chileDeliveryChannel,
        }
      })

      if (decoded.mapPin) {
        setMapPin(decoded.mapPin)
      }

      if (decoded.couponCode) {
        setCouponCode(decoded.couponCode)
      }

      if (decoded.items?.length) {
        clearCart()
        decoded.items.forEach((item) => {
          const quantity = Number(item.quantity ?? 1)
          for (let index = 0; index < quantity; index += 1) {
            addItem({
              id: item.id,
              name: item.name,
              nameEs: item.nameEs ?? item.name,
              brand: item.brand ?? '',
              price: item.price,
              image: item.image,
            })
          }
        })
      }
    }

    // If using new token-based system, fetch from API
    if (sessionToken) {
      void (async () => {
        try {
          const res = await fetch(`/api/checkout/load-session?token=${encodeURIComponent(sessionToken)}`)
          if (!res.ok) {
            console.error('Failed to load session:', res.status)
            setStatusMessage('No pudimos cargar la sesión de compra compartida.')
            return
          }
          const decoded = await res.json()
          loadSessionData(decoded)
        } catch (e) {
          console.error('Error loading token session:', e)
          setStatusMessage('Error al cargar la sesión compartida.')
        }
      })()
      return
    }

    // Fallback: old URL-embedded session (backward compatibility)
    if (sharedSessionParam) {
      try {
        const decoded = JSON.parse(decodeURIComponent(sharedSessionParam))
        loadSessionData(decoded)
      } catch {
        // Ignore malformed shared sessions and keep the regular checkout flow.
      }
    }
  }, [searchParams, addItem, clearCart])
  
  const isChile = ['chile', 'cl', 'república de chile', 'republic of chile'].includes(normCountry(formData.country))

  const shippingCost = useMemo(() => {
    if (shippingKindForCountry(formData.country) === 'international') {
      return Number.isFinite(INTERNATIONAL_CLP) ? INTERNATIONAL_CLP : 25000
    }
    if (isChile) {
      return chileQuoteClp ?? 0
    }
    return 0
  }, [formData.country, isChile, chileQuoteClp])

  const cartLines = useMemo(
    () => items.map((i) => ({ productId: i.id, quantity: i.quantity })),
    [items]
  )

  // Detect return from Mercado Pago with failure/pending and cancel stale order
  useEffect(() => {
    const status = searchParams.get('status')
    const orderId = searchParams.get('order')
    if (!status || !orderId) return
    const lowered = status.toLowerCase()
    if (!['failure', 'pending', 'cancelled', 'canceled', 'back'].includes(lowered)) return
    if (handledReturnRef.current === orderId) return

    handledReturnRef.current = orderId
    setStatusMessage('Producto no comprado, intenta de nuevo.')

    const orderAccessToken = getBuyerOrderAccessToken(orderId)
    if (!orderAccessToken) return

    void fetch('/api/checkout/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, status: lowered, orderAccessToken }),
    }).catch(() => {
      // Silently ignore; this is a best-effort cancellation
    })
  }, [searchParams])

  useEffect(() => {
    const status = searchParams.get('status')
    if (status?.toLowerCase() === 'approved') {
      clearCart()
    }
  }, [searchParams, clearCart])

  const fetchChileShippingQuote = useCallback(async () => {
    if (formData.shippingKind !== 'national' || !isChile || String(formData.chileDeliveryChannel) === 'tienda') return
    if (!formData.chileRegionCode.trim()) {
      setChileQuoteClp(null)
      setChileQuoteDetail(null)
      setChileQuoteNote('Selecciona la región de destino en Chile.')
      return
    }
    setChileQuoteLoading(true)
    setChileQuoteNote(null)
    try {
      const res = await fetch('/api/shipping-quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          country: formData.country || 'Chile',
          chileRegionCode: formData.chileRegionCode,
          chileDeliveryChannel: formData.chileDeliveryChannel,
          items: cartLines,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setChileQuoteClp(null)
        setChileQuoteDetail(null)
        setChileQuoteNote(data.error || 'No se pudo cotizar el envío.')
        return
      }
      if (typeof data.shippingClp === 'number') {
        setChileQuoteClp(data.shippingClp)
        setChileQuoteDetail({
          totalGrams: data.totalGrams,
          parcelLabel: data.parcel?.label ?? '',
          eta: data.eta ?? '',
          regionLabel: data.regionLabel ?? '',
          shipmentCount: typeof data.shipmentCount === 'number' ? data.shipmentCount : undefined,
          breakdown: Array.isArray(data.breakdown) ? data.breakdown : [],
        })
        setChileQuoteNote(typeof data.note === 'string' ? data.note : null)
      }
    } catch {
      setChileQuoteNote('Error de red al cotizar envío.')
      setChileQuoteClp(null)
      setChileQuoteDetail(null)
    } finally {
      setChileQuoteLoading(false)
    }
  }, [
    formData.shippingKind,
    formData.country,
    formData.chileRegionCode,
    formData.chileDeliveryChannel,
    isChile,
    cartLines,
  ])

  useEffect(() => {
    if (formData.shippingKind !== 'national' || !isChile) {
      setChileQuoteClp(null)
      setChileQuoteDetail(null)
      setChileQuoteNote(null)
      return
    }
    const timer = window.setTimeout(() => {
      void fetchChileShippingQuote()
    }, 450)
    return () => window.clearTimeout(timer)
  }, [formData.shippingKind, isChile, fetchChileShippingQuote])
  
  // Calculate discount
  let discount = 0
  if (appliedCoupon) {
    if (appliedCoupon.type === 'percentage') {
      discount = Math.min(subtotal, Math.round((subtotal * appliedCoupon.value) / 100))
    } else if (appliedCoupon.type === 'free_shipping') {
      discount = shippingCost
    } else {
      discount = Math.min(subtotal, Math.round(appliedCoupon.value))
    }
  }
  
  const isPickup = isChile && formData.shippingKind === 'national' && String(formData.chileDeliveryChannel) === 'tienda'
  const finalShipping = onlyServices || isPickup ? 0 : shippingCost
  const total = subtotal + finalShipping - discount + servicesTotal

  const handleShareCheckoutLink = async () => {
    setShareBusy(true)
    setShareMessage(null)

    try {
      const sessionPayload = {
        couponCode: appliedCoupon?.code || couponCode || null,
        items: items.map((item) => ({
          id: item.id,
          quantity: item.quantity,
        })),
      }

      const res = await fetch('/api/checkout/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sessionPayload),
      })

      if (!res.ok) {
        throw new Error('share_failed')
      }

      const { shareUrl } = await res.json() as { shareUrl: string }

      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl)
      } else {
        window.prompt('Copia este enlace para compartirlo con el comprador', shareUrl)
        setShareBusy(false)
        return
      }

      setShareMessage('✓ Enlace copiado al portapapeles y listo para compartir con el comprador.')
    } catch (e) {
      console.error('Share error:', e)
      setShareMessage('No se pudo generar el enlace. Intenta de nuevo.')
    } finally {
      setShareBusy(false)
    }
  }
  
  const handleApplyCoupon = async () => {
    setCouponError('')
    
    if (!couponCode.trim()) {
      setCouponError('Ingresa un codigo')
      return
    }

    if (!formData.email.trim()) {
      setCouponError('Ingresa tu correo antes de aplicar un cupon')
      return
    }

    setCouponBusy(true)
    try {
      const res = await fetch('/api/coupons/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: couponCode,
          subtotal,
          shippingCost,
          buyerEmail: formData.email,
          userId: user?.type === 'buyer' ? user.id : null,
          items: items.map((item) => ({ productId: item.id })),
        }),
      })

      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(json.error || 'Cupón inválido o expirado')
      }

      if (!json.ok || !json.coupon) {
        throw new Error('Cupón inválido o expirado')
      }

      setAppliedCoupon({
        id: json.coupon.id,
        code: json.coupon.code,
        title: json.coupon.title,
        type: json.coupon.type,
        value: Number(json.coupon.value ?? 0),
        brandName: json.coupon.brandName ?? null,
      })
      setCouponError('')
      setCouponCode(String(json.coupon.code ?? couponCode).toUpperCase())
    } catch (error) {
      setAppliedCoupon(null)
      setCouponError(error instanceof Error ? error.message : 'Cupón inválido o expirado')
    } finally {
      setCouponBusy(false)
    }
  }
  
  const handleRemoveCoupon = () => {
    setAppliedCoupon(null)
    setCouponCode('')
  }
  
  const handleAddressSelect = (addressId: string) => {
    setSelectedAddressId(addressId)
    if (user?.type === 'buyer') {
      const address = user.addresses.find(a => a.id === addressId)
      if (address) {
        setFormData(prev => ({
          ...prev,
          fullName: address.fullName,
          phone: address.phone,
          address: address.street,
          city: address.city,
          state: address.state,
          zip: address.zipCode,
          country: address.country,
          shippingKind: shippingKindForCountry(address.country),
        }))
      }
    }
  }
  
  const chileShippingBlocked =
    formData.shippingKind === 'national' &&
    isChile &&
    (chileQuoteLoading || chileQuoteClp == null || !formData.chileRegionCode.trim())

  const stepError = () => {
    if (step === 'datos' && (!formData.fullName.trim() || !/^\S+@\S+\.\S+$/.test(formData.email) || !formData.phone.trim())) {
      return 'Completa tu nombre, un correo válido y tu teléfono.'
    }
    if (step === 'ubicacion') {
      if (![formData.address, formData.city, formData.state, formData.zip, formData.country].every((v) => v.trim())) return 'Completa todos los datos de tu dirección.'
      if (!mapPin) return 'Marca el punto exacto en el mapa.'
    }
    if (step === 'envio' && !isPickup && chileShippingBlocked) return 'Selecciona región y tipo de entrega y espera la cotización.'
    return ''
  }

  const goNext = () => {
    const error = stepError()
    setSubmitError(error || null)
    if (error) return
    setStepIndex((i) => i + 1)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const useMyLocation = () => {
    navigator.geolocation?.getCurrentPosition(
      ({ coords }) => { setMapPin({ lat: coords.latitude, lng: coords.longitude }); setGeoKey((n) => n + 1) },
      () => setSubmitError('No pudimos obtener tu ubicación. Marca el punto en el mapa.'),
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    // La tecla Enter avanza de paso en vez de pagar
    if (step !== 'pago') { goNext(); return }

    if (submitLock.current) return
    submitLock.current = true
    
    // Validar que se haya seleccionado un punto en el mapa
    if (!onlyServices && !mapPin) {
      setSubmitError('Debes seleccionar un punto exacto en el mapa para completar tu compra.')
      submitLock.current = false
      return
    }
    
    if (!onlyServices && !isPickup && chileShippingBlocked) {
      setSubmitError('Selecciona región y tipo de entrega y espera la cotización de envío.')
      submitLock.current = false
      return
    }
    
    // Validar que la región y ciudad sean consistentes en Chile
    if (isChile && formData.shippingKind === 'national' && formData.chileRegionCode && formData.city) {
      const detectedRegion = getRegionForCommune(formData.city)
      if (detectedRegion) {
        const normalizedDetected = normalizeRegionCode(detectedRegion)
        const normalizedSelected = normalizeRegionCode(formData.chileRegionCode)
        if (normalizedDetected !== normalizedSelected) {
          setSubmitError(
            `La comuna "${formData.city}" pertenece a la región ${CHILE_SHIPPING_REGIONS.find((r) => r.code === normalizedDetected)?.label || detectedRegion}, ` +
            `pero seleccionaste ${CHILE_SHIPPING_REGIONS.find((r) => r.code === normalizedSelected)?.label || formData.chileRegionCode}. ` +
            `Por favor, corrige la región o verifica la comuna para evitar fraudes de envío.`
          )
          submitLock.current = false
          return
        }
      }
    }
    
    setIsSubmitting(true)
    setSubmitError(null)

    try {
      const payload = {
        items: items.map((item) => ({
          productId: item.id,
          quantity: item.quantity,
        })),
        buyerEmail: formData.email,
        buyerName: formData.fullName,
        buyerPhone: formData.phone,
        shippingAddress: {
          street: formData.address,
          city: formData.city,
          state: formData.state,
          zip: formData.zip,
          country: formData.country,
          ...(mapPin ? { lat: mapPin.lat, lng: mapPin.lng } : {}),
        },
        shippingKind: formData.shippingKind,
        chileRegionCode:
          formData.shippingKind === 'national' && isChile ? formData.chileRegionCode : undefined,
        chileDeliveryChannel:
          formData.shippingKind === 'national' && isChile ? formData.chileDeliveryChannel : undefined,
        couponCode: onlyServices ? undefined : appliedCoupon?.code || couponCode || undefined,
        appointmentIds: bookings.map((b) => b.id),
        bookingToken: bookingToken(),
        bmiVisitor: getBmiVisitor(),
      }

      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}))
        throw new Error(errorData.error || 'Checkout failed')
      }

      const data = await res.json() as {
        initPoint?: string
        orderId?: string
        orderAccessToken?: string
      }

      if (data?.initPoint && data.orderId && data.orderAccessToken) {
        saveBuyerOrderAccessToken(data.orderId, data.orderAccessToken)
        // Redirect to Mercado Pago hosted checkout
        window.location.href = data.initPoint
      } else {
        throw new Error('Payment link not received')
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'An error occurred'
      setSubmitError(message)
    } finally {
      setIsSubmitting(false)
      submitLock.current = false
    }
  }
  
  const handleInputChange = (field: string, value: string | boolean) => {
    setFormData(prev => {
      const updated = { ...prev, [field]: value }
      
      // Auto-detectar región cuando ingresa une en Chile
      if (field === 'city' && value && isChile && formData.shippingKind === 'national') {
        const detectedRegion = getRegionForCommune(String(value))
        if (detectedRegion) {
          const row = CHILE_SHIPPING_REGIONS.find((r) => r.code === normalizeRegionCode(detectedRegion))
          if (row) {
            updated.chileRegionCode = row.code
            // Disparar cotización automáticamente
            setTimeout(() => {
              // La próxima vez que se renderize, fetchChileShippingQuote se ejecutará
            }, 100)
          }
        }
      }
      
      return updated
    })
  }
  
  if (items.length === 0 && bookings.length === 0) {
    if (!bookingsLoaded) return <CheckoutFallback />
    return (
      <div className="min-h-screen flex flex-col">
        <Navbar />
        <main className="flex-1 flex items-center justify-center bg-background">
          <div className="text-center">
            <h1 className="font-serif text-2xl font-semibold mb-4">{t('cart.empty')}</h1>
            <Button asChild className="bg-accent hover:bg-accent/90 text-accent-foreground">
              <Link href="/shop">{t('cart.continueShopping')}</Link>
            </Button>
          </div>
        </main>
        <Footer />
      </div>
    )
  }
  
  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <main className="flex-1 bg-background">
        <div className="container mx-auto px-4 py-8">
          {/* Breadcrumb */}
          <nav className="flex items-center gap-2 text-sm text-muted-foreground mb-8">
            <Link href="/" className="hover:text-foreground transition-colors">{t('nav.home')}</Link>
            <ChevronRight className="h-4 w-4" />
            <Link href="/shop" className="hover:text-foreground transition-colors">{t('nav.shop')}</Link>
            <ChevronRight className="h-4 w-4" />
            <span className="text-foreground">{t('checkout.title')}</span>
          </nav>
          
          <h1 className="font-serif text-3xl font-semibold text-foreground mb-8">{t('checkout.title')}</h1>
          
          {statusMessage && (
            <div className="mb-6 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {statusMessage}
            </div>
          )}
          
          <div className="mb-6 grid gap-2" style={{ gridTemplateColumns: `repeat(${steps.length}, 1fr)` }}>
            {steps.map((s, i) => (
              <button key={s} type="button" disabled={i > stepIndex} onClick={() => { setStepIndex(i); setSubmitError(null) }} className="text-center text-xs">
                <span className={`mb-1 block h-1.5 rounded-full ${i <= stepIndex ? 'bg-accent' : 'bg-border'}`} />
                <span className={s === step ? 'font-semibold' : 'text-muted-foreground'}>
                  {{ datos: 'Mis datos', ubicacion: 'Ubicación', envio: 'Envío', pago: 'Pago' }[s]}
                </span>
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} noValidate>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
              {/* Checkout Form */}
              <div className="lg:col-span-2 space-y-8">
                {/* Shipping Information */}
                <section className={`bg-card rounded-2xl p-6 border border-border/50 ${step === 'pago' ? 'hidden' : ''}`}>
                  <h2 className="font-serif text-xl font-semibold mb-6">{step === 'datos' ? 'Mis datos' : step === 'envio' ? 'Tipo de envío' : t('checkout.shipping')}</h2>
                  
                  {/* Saved Addresses Selector */}
                  {step === 'ubicacion' && isAuthenticated && userType === 'buyer' && user?.type === 'buyer' && user.addresses.length > 0 && (
                    <div className="mb-6">
                      <Label className="mb-2 block">
                        Direcciones Guardadas
                      </Label>
                      <Select value={selectedAddressId} onValueChange={handleAddressSelect}>
                        <SelectTrigger>
                          <SelectValue placeholder="Seleccionar direccion" />
                        </SelectTrigger>
                        <SelectContent>
                          {user.addresses.map((address) => (
                            <SelectItem key={address.id} value={address.id}>
                              {address.label} - {address.street}, {address.city}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                  
                  <div className={step === 'datos' ? 'grid grid-cols-1 md:grid-cols-2 gap-4' : 'hidden'}>
                    <div className="md:col-span-2">
                      <Label htmlFor="fullName">{t('checkout.fullName')}</Label>
                      <Input
                        id="fullName"
                        value={formData.fullName}
                        onChange={(e) => handleInputChange('fullName', e.target.value)}
                        required
                        className="mt-1"
                      />
                    </div>
                    
                    <div>
                      <Label htmlFor="email">{t('checkout.email')}</Label>
                      <Input
                        id="email"
                        type="email"
                        value={formData.email}
                        onChange={(e) => handleInputChange('email', e.target.value)}
                        required
                        className="mt-1"
                      />
                    </div>
                    
                    <div>
                      <Label htmlFor="phone">{t('checkout.phone')}</Label>
                      <Input
                        id="phone"
                        type="tel"
                        value={formData.phone}
                        onChange={(e) => handleInputChange('phone', e.target.value)}
                        required
                        className="mt-1"
                      />
                    </div>
                  </div>

                  <div className={step === 'ubicacion' ? 'grid grid-cols-1 md:grid-cols-2 gap-4' : 'hidden'}>
                    <div className="md:col-span-2">
                      <Button type="button" variant="outline" className="w-full rounded-full" onClick={useMyLocation}>
                        Usar mi ubicación actual
                      </Button>
                    </div>
                    <div className="md:col-span-2">
                      <Label htmlFor="address">{t('checkout.address')}</Label>
                      <Input
                        id="address"
                        value={formData.address}
                        onChange={(e) => handleInputChange('address', e.target.value)}
                        required
                        className="mt-1"
                      />
                    </div>
                    
                    <div>
                      <Label htmlFor="city">Ciudad/Comuna</Label>
                      {formData.country === 'Chile' ? (
                        formData.chileRegionCode ? (
                          <Select
                            value={formData.city}
                            onValueChange={(commune) => {
                              setFormData(prev => ({ ...prev, city: commune }))
                            }}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="Selecciona una comuna" />
                            </SelectTrigger>
                            <SelectContent className="max-h-[280px]">
                              {availableCommunes.length > 0 ? (
                                availableCommunes.map((commune) => (
                                  <SelectItem key={commune} value={commune}>
                                    {commune}
                                  </SelectItem>
                                ))
                              ) : (
                                <div className="p-2 text-sm text-muted-foreground">
                                  No hay comunas disponibles
                                </div>
                              )}
                            </SelectContent>
                          </Select>
                        ) : (
                          <div className="p-3 rounded-lg bg-muted/50 border border-border text-sm text-muted-foreground">
                            Selecciona una región primero para ver las comunas disponibles
                          </div>
                        )
                      ) : (
                        <Input
                          id="city"
                          value={formData.city}
                          onChange={(e) => handleInputChange('city', e.target.value)}
                          required
                          className="mt-1"
                          placeholder="Ej: Buenos Aires, Bogotá..."
                        />
                      )}
                    </div>
                    
                    <div>
                      <Label htmlFor="state">Región/Provincia</Label>
                      {formData.country === 'Chile' ? (
                        <Select
                          value={formData.chileRegionCode}
                          onValueChange={(code) => {
                            handleInputChange('chileRegionCode', code)
                            // Actualizar comunas cuando cambia región
                            const regionData = CHILE_REGIONS_COMMUNES[code]
                            if (regionData) {
                              setAvailableCommunes(regionData.communes.sort())
                            }
                            // Limpiar ciudad seleccionada
                            setFormData(prev => ({
                              ...prev,
                              city: '',
                              state: CHILE_SHIPPING_REGIONS.find(r => r.code === code)?.label || ''
                            }))
                          }}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="Selecciona región" />
                          </SelectTrigger>
                          <SelectContent className="max-h-[280px]">
                            {CHILE_SHIPPING_REGIONS.map((r) => (
                              <SelectItem key={r.code} value={r.code}>
                                {r.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <Input
                          id="state"
                          value={formData.state}
                          onChange={(e) => handleInputChange('state', e.target.value)}
                          required
                          className="mt-1"
                          placeholder="Ej: Buenos Aires, São Paulo..."
                        />
                      )}
                    </div>
                    
                    <div>
                      <Label htmlFor="zip">{t('checkout.zip')}</Label>
                      <Input
                        id="zip"
                        value={formData.zip}
                        onChange={(e) => handleInputChange('zip', e.target.value)}
                        required
                        className="mt-1"
                      />
                    </div>
                    
                    <div>
                      <Label htmlFor="country">{t('checkout.country')}</Label>
                      <Select
                        value={formData.country}
                        onValueChange={(value) => {
                          setFormData(prev => {
                            return {
                              ...prev,
                              country: value,
                              shippingKind: shippingKindForCountry(value),
                              chileRegionCode: '',
                              city: '',
                              state: ''
                            }
                          })
                          setAvailableCommunes([])
                          setMapPin(null)
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Selecciona país" />
                        </SelectTrigger>
                        <SelectContent>
                          {LATIN_AMERICA_COUNTRIES.map((country) => (
                            <SelectItem key={country.code} value={country.name}>
                              {country.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="md:col-span-2 space-y-2 pt-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label className="text-foreground">
                          Ubicación en el mapa {formData.country !== 'Chile' && '(requerido para confirmar compra)'}
                        </Label>
                        {mapPin != null && (
                          <Button type="button" variant="ghost" size="sm" onClick={() => setMapPin(null)}>
                            Quitar marcador
                          </Button>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Haz clic en el mapa para marcar el punto exacto de entrega. El mapa está centrado en la capital de {formData.country}.
                      </p>
                      {(() => {
                        const country = getCountryByName(formData.country)
                        const center: [number, number] = country 
                          ? [country.lat, country.lng]
                          : [-33.4489, -70.6693]
                        return (
                          <AddressMapPicker key={geoKey} value={mapPin} onChange={setMapPin} center={center} />
                        )
                      })()}
                    </div>
                  </div>
                  
                  {/* Envío: Chile por peso / región / Blue Express */}
                  <div className={step === 'envio' ? 'space-y-4' : 'hidden'}>
                    <Label className="mb-1 block">Ámbito del envío</Label>
                    <RadioGroup
                      value={formData.shippingKind}
                      onValueChange={(value) => {
                        if (value !== shippingKindForCountry(formData.country)) {
                          return
                        }
                        handleInputChange('shippingKind', value as 'national' | 'international')
                      }}
                      className="space-y-3"
                    >
                      <label className={`flex items-center gap-3 p-4 rounded-xl border border-border transition-colors ${
                        shippingKindForCountry(formData.country) === 'national'
                          ? 'cursor-pointer hover:border-accent has-[:checked]:border-accent has-[:checked]:bg-accent/5'
                          : 'cursor-not-allowed opacity-50'
                      }`}>
                        <RadioGroupItem 
                          value="national" 
                          id="ship-national"
                          disabled={shippingKindForCountry(formData.country) !== 'national'}
                        />
                        <div className="flex-1">
                          <p className="font-medium">Chile</p>
                          <p className="text-sm text-muted-foreground">
                            Tarifa según región, tipo de entrega y peso del carrito (ml → gramos por producto).
                          </p>
                        </div>
                      </label>
                      <label className={`flex items-center gap-3 p-4 rounded-xl border border-border transition-colors ${
                        shippingKindForCountry(formData.country) === 'international'
                          ? 'cursor-pointer hover:border-accent has-[:checked]:border-accent has-[:checked]:bg-accent/5'
                          : 'cursor-not-allowed opacity-50'
                      }`}>
                        <RadioGroupItem
                          value="international"
                          id="ship-international"
                          disabled={shippingKindForCountry(formData.country) !== 'international'}
                        />
                        <div className="flex-1">
                          <p className="font-medium">Internacional</p>
                          <p className="text-sm text-muted-foreground">
                            {formatClp(Number.isFinite(INTERNATIONAL_CLP) ? INTERNATIONAL_CLP : 25000)} envío estimado
                          </p>
                        </div>
                      </label>
                    </RadioGroup>

                    {formData.shippingKind === 'national' && isChile && (
                      <div className="space-y-4 rounded-xl border border-border/60 p-4 bg-muted/30">
                        <div>
                          <Label className="mb-2 block">Región de destino</Label>
                          <Select
                            value={formData.chileRegionCode || undefined}
                            onValueChange={(code) => {
                              const row = CHILE_SHIPPING_REGIONS.find((r) => r.code === code)
                              setFormData((prev) => ({
                                ...prev,
                                chileRegionCode: code,
                                state: row?.label ?? prev.state,
                              }))
                            }}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="Selecciona región" />
                            </SelectTrigger>
                            <SelectContent className="max-h-[280px]">
                              {CHILE_SHIPPING_REGIONS.map((r) => (
                                <SelectItem key={r.code} value={r.code}>
                                  {r.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <p className="text-xs text-muted-foreground mt-1">
                            Zona logística:{' '}
                            {formData.chileRegionCode
                              ? CHILE_SHIPPING_REGIONS.find((x) => x.code === formData.chileRegionCode)?.zone ?? '—'
                              : '—'}
                          </p>
                        </div>

                        <div>
                          <Label className="mb-2 block">Tipo de entrega (Chile)</Label>
                          <RadioGroup
                            value={formData.chileDeliveryChannel}
                            onValueChange={(value) =>
                              handleInputChange('chileDeliveryChannel', value as 'domicilio' | 'punto')
                            }
                            className="space-y-2"
                          >
                            <label className="flex items-center gap-2 cursor-pointer rounded-lg border border-transparent p-2 has-[:checked]:border-accent has-[:checked]:bg-background">
                              <RadioGroupItem value="domicilio" id="del-dom" />
                              <span className="text-sm">Despacho a domicilio</span>
                            </label>
                            <label className="flex items-center gap-2 cursor-pointer rounded-lg border border-transparent p-2 has-[:checked]:border-accent has-[:checked]:bg-background">
                              <RadioGroupItem value="punto" id="del-punto" />
                              <span className="text-sm">Retiro en punto (Blue Express u operador asociado)</span>
                            </label>
                            {pickup && (
                              <label className="flex items-center gap-2 cursor-pointer rounded-lg border border-transparent p-2 has-[:checked]:border-accent has-[:checked]:bg-background">
                                <RadioGroupItem value="tienda" id="del-tienda" />
                                <span className="text-sm">Retiro en tienda (gratis): {pickup.address}</span>
                              </label>
                            )}
                          </RadioGroup>
                          <p className="text-xs text-muted-foreground mt-2">
                            Esto aplica solo a Blue Express: bulto XS hasta 0,5 kg; S hasta 3 kg. Si superas 3 kg se
                            cotizan varios bultos S. Chile Express y grupos personalizados usan su propia tarifa.
                          </p>
                        </div>

                        <div className="text-sm text-muted-foreground space-y-1">
                          {chileQuoteLoading && <p>Cotizando envío…</p>}
                          {!chileQuoteLoading && chileQuoteNote && <p>{chileQuoteNote}</p>}
                          {!chileQuoteLoading && chileQuoteClp != null && chileQuoteDetail && (
                            <div className="space-y-1">
                              <p className="text-foreground font-medium">Envío: {formatClp(chileQuoteClp)}</p>
                              {chileQuoteDetail.shipmentCount && chileQuoteDetail.shipmentCount > 1 && chileQuoteDetail.breakdown?.length ? (
                                <div className="space-y-1 text-xs text-muted-foreground">
                                  {chileQuoteDetail.breakdown.map((part) => (
                                    <p key={part.key}>
                                      {part.label}: {formatClp(part.shippingClp)}
                                      {part.eta ? ` · ${part.eta}` : ''}
                                    </p>
                                  ))}
                                </div>
                              ) : chileQuoteDetail.parcelLabel ? (
                                <p className="text-xs text-muted-foreground">
                                  {chileQuoteDetail.totalGrams ? `~${chileQuoteDetail.totalGrams} g totales · ` : ''}
                                  {chileQuoteDetail.parcelLabel}
                                  {chileQuoteDetail.eta ? ` · ${chileQuoteDetail.eta}` : ''}
                                </p>
                              ) : chileQuoteDetail.breakdown?.[0] ? (
                                <p className="text-xs text-muted-foreground">
                                  {chileQuoteDetail.breakdown[0].label}
                                  {chileQuoteDetail.breakdown[0].eta ? ` · ${chileQuoteDetail.breakdown[0].eta}` : ''}
                                </p>
                              ) : null}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {formData.shippingKind === 'international' && (
                      <p className="mt-1 text-sm text-muted-foreground">
                        El envío internacional usa tarifa fija en esta tienda. Indica país y dirección completos.
                      </p>
                    )}
                  </div>
                </section>
                
                {/* Payment Method */}
                <section className={`bg-card rounded-2xl p-6 border border-border/50 ${step === 'pago' ? '' : 'hidden'}`}>
                  <h2 className="font-serif text-xl font-semibold mb-6">{t('checkout.payment')}</h2>

                  <div className="p-4 rounded-xl border border-accent/40 bg-accent/5">
                    <p className="font-semibold mb-1">Mercado Pago</p>
                    <p className="text-sm text-muted-foreground">
                      Serás redirigido a Mercado Pago para completar tu pago de forma segura
                      con tarjetas, débito o billeteras locales. Nunca almacenamos los datos de tu tarjeta.
                    </p>
                  </div>
                </section>
                
                {/* Create Account Option - only show if not logged in */}
                {step === 'datos' && !isAuthenticated && (
                  <label className="flex items-center gap-3 cursor-pointer">
                    <Checkbox
                      checked={formData.createAccount}
                      onCheckedChange={(checked) => handleInputChange('createAccount', !!checked)}
                    />
                    <span className="text-sm">{t('checkout.createAccount')}</span>
                  </label>
                )}
              </div>
              
              {/* Order Summary */}
              <div className="lg:col-span-1">
                <div className="receipt lg:sticky lg:top-24">
                  <p className="text-center font-serif text-2xl font-semibold">Beauty &amp; Therapy</p>
                  <h2 className="mb-4 border-b border-dashed border-border pb-3 text-center text-xs uppercase tracking-widest">{t('checkout.orderSummary')}</h2>
                  
                  {/* Items */}
                  <ul className="space-y-4 mb-6">
                    {bookings.map((b) => (
                      <div key={b.id} className="flex items-start justify-between gap-2 text-sm">
                        <div>
                          <p>1x {b.name}</p>
                          <p className="text-xs capitalize text-muted-foreground">{formatSlot(b.startsAt)} · {b.durationMin} min</p>
                          <button type="button" className="text-xs text-accent" onClick={() => removeBooking(b.id)}>Eliminar</button>
                        </div>
                        <span>{formatClp(b.price)}</span>
                      </div>
                    ))}
                    {items.map((item) => (
                      <li key={item.id} className="flex gap-3">
                        <div className="relative h-16 w-16 rounded-lg overflow-hidden bg-muted shrink-0">
                          <Image
                            src={item.image}
                            alt={item.name}
                            fill
                            className="object-cover"
                          />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium truncate">{item.name}</p>
                          <p className="text-xs text-muted-foreground">{item.brand}</p>
                          <p className="text-sm mt-1">
                            {item.quantity} x {formatClp(item.price)}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                  
                  {/* Coupon Code Section */}
                  <div className="border-t border-border pt-4 mb-4">
                    <Label className="mb-2 block flex items-center gap-2">
                      <Ticket className="h-4 w-4" />
                      Cupon de Descuento
                    </Label>
                    
                    {appliedCoupon ? (
                      <div className="flex items-center justify-between p-3 rounded-lg bg-green-50 border border-green-200">
                        <div className="flex items-center gap-2">
                          <Check className="h-4 w-4 text-green-600" />
                          <span className="font-mono font-medium text-green-700">{appliedCoupon.code}</span>
                          <span className="text-sm text-green-600">
                            (-{appliedCoupon.type === 'percentage' ? `${appliedCoupon.value}%` : appliedCoupon.type === 'free_shipping' ? 'envio gratis' : formatClp(appliedCoupon.value)})
                          </span>
                        </div>
                        <button 
                          type="button"
                          onClick={handleRemoveCoupon}
                          className="text-green-600 hover:text-green-800"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                        <div className="space-y-2">
                          <div className="flex gap-2">
                            <Input
                              placeholder="Codigo de cupon"
                              value={couponCode}
                              onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                              className="font-mono"
                            />
                            <Button type="button" variant="outline" onClick={() => void handleApplyCoupon()} disabled={couponBusy}>
                              {couponBusy ? 'Validando...' : 'Aplicar'}
                            </Button>
                        </div>
                        {couponError && (
                          <p className="text-sm text-destructive">{couponError}</p>
                        )}
                        <p className="text-xs text-muted-foreground">
                          Los cupones de vendedor se validan con tu correo y no pueden reutilizarse por el mismo cliente.
                        </p>
                      </div>
                    )}
                  </div>
                  
                  {/* Totals */}
                  <div className="space-y-2 border-t border-border pt-4">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground">{t('cart.subtotal')}</span>
                      <span>{formatClp(subtotal)}</span>
                    </div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground">{t('cart.shipping')}</span>
                      <span>{formatClp(finalShipping)}</span>
                    </div>
                    {discount > 0 && (
                      <div className="flex items-center justify-between text-sm text-green-600">
                        <span>Descuento</span>
                        <span>-{formatClp(discount)}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between font-semibold text-lg pt-2 border-t border-border">
                      <span>{t('cart.total')}</span>
                      <span>{formatClp(total)}</span>
                    </div>
                  </div>
                  
                  <div className="mt-6 space-y-3">
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full"
                      onClick={() => void handleShareCheckoutLink()}
                      disabled={shareBusy}
                    >
                      {shareBusy ? 'Preparando enlace...' : 'Compartir link de compra'}
                      <Copy className="ml-2 h-4 w-4" />
                    </Button>

                    <p className="text-xs text-muted-foreground text-center">
                      Comparte un enlace con los productos y datos ya cargados para que el comprador revise y complete la compra.
                    </p>

                    {shareMessage && (
                      <div className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-700">
                        {shareMessage}
                      </div>
                    )}
                  </div>

                  {/* Submit Button */}
                  {step !== 'pago' ? (
                    <Button key="next" type="button" className="w-full mt-6 rounded-full bg-accent hover:bg-accent/90 text-accent-foreground" onClick={goNext}>
                      Continuar
                    </Button>
                  ) : (
                    <Button
                      key="pay"
                      type="submit"
                      className="w-full mt-6 rounded-full bg-accent hover:bg-accent/90 text-accent-foreground"
                      disabled={isSubmitting || (!onlyServices && !isPickup && chileShippingBlocked)}
                    >
                      {isSubmitting ? t('common.loading') : t('checkout.placeOrder')}
                    </Button>
                  )}
                  {submitError && (
                    <p className="text-sm text-destructive mt-3 text-center">{submitError}</p>
                  )}
                </div>
              </div>
            </div>
          </form>
        </div>
      </main>
      <Footer />
    </div>
  )
}

function CheckoutFallback() {
  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <main className="flex-1 bg-background">
        <div className="container mx-auto px-4 py-8">
          <div className="rounded-2xl border border-border/50 bg-card p-6 text-sm text-muted-foreground">
            Cargando checkout...
          </div>
        </div>
      </main>
      <Footer />
    </div>
  )
}

export default function CheckoutPage() {
  return (
    <Suspense fallback={<CheckoutFallback />}>
      <CheckoutContent />
    </Suspense>
  )
}
