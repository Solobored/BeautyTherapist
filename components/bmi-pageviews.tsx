'use client'
import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { getBmiVisitor } from '@/lib/bmi/track'

export function BmiPageviews() {
  const path = usePathname()
  useEffect(() => {
    if (/^\/(seller|account|auth|api)/.test(path)) return
    const q = new URLSearchParams(window.location.search)
    let utm = { source: q.get('utm_source'), campaign: q.get('utm_campaign') }
    const session = getBmiVisitor()
    if (!session) return
    try {
      if (utm.source) sessionStorage.setItem('bt-bmi-utm', JSON.stringify(utm))
      else utm = JSON.parse(sessionStorage.getItem('bt-bmi-utm') ?? 'null') ?? utm
    } catch { /* sin almacenamiento */ }
    void fetch('/api/bmi/page', { method: 'POST', keepalive: true, body: JSON.stringify({ session, path, ...utm }) }).catch(() => {})
  }, [path])
  return null
}
