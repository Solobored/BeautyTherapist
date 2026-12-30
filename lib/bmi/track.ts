import { readStoredCookieConsent } from '@/lib/cookie-consent'

export function getBmiVisitor(): string | undefined {
  try {
    if (readStoredCookieConsent() !== 'accepted') return undefined
    let visitor = sessionStorage.getItem('bt-bmi-visitor')
    if (!visitor) sessionStorage.setItem('bt-bmi-visitor', (visitor = crypto.randomUUID()))
    return visitor
  } catch { return undefined }
}

/** Registra un evento propio, solo si el visitante aceptó las cookies. */
export function trackBmi(productId: string, type: 'view' | 'add_to_cart' | 'checkout') {
  try {
    const visitor = getBmiVisitor()
    if (!visitor) return
    void fetch('/api/bmi/track', { method: 'POST', keepalive: true, body: JSON.stringify({ productId, type, visitor }) }).catch(() => {})
  } catch { /* la analítica nunca debe romper la tienda */ }
}
