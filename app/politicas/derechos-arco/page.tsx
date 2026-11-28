import type { Metadata } from 'next'
import DataRightsRequestForm from '@/components/data-rights-request-form'
import { toAbsoluteUrl } from '@/lib/site-url'

export const metadata: Metadata = {
  title: 'Ejercicio de derechos ARCO+',
  description:
    'Solicita acceso, rectificación, cancelación, oposición, portabilidad o bloqueo de tus datos personales.',
  alternates: {
    canonical: toAbsoluteUrl('/politicas/derechos-arco'),
  },
}

export default function DataRightsRequestPage() {
  return <DataRightsRequestForm />
}
