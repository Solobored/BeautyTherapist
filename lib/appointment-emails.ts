import { supabaseServer } from '@/lib/supabase-server'
import { deliverEmail, escapeHtml } from '@/lib/email'
import { formatSlot } from '@/lib/services'
import { formatClp } from '@/lib/utils'

export type AppointmentMail = {
  id: string
  startsAt: string
  endsAt: string
  service: string
  description: string
  preparation: string
  arriveBeforeMin: number
  brand: string
  address: string
  price: number
}

const hour = (date: Date) =>
  new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false }).format(date)

const lines = (text: string) => escapeHtml(text).replace(/\n/g, '<br>')

export function buyerHtml(name: string, a: AppointmentMail) {
  const arrive = hour(new Date(new Date(a.startsAt).getTime() - a.arriveBeforeMin * 60_000))
  return `
    <p>Hola ${escapeHtml(name)}, ¡gracias por tu reserva!</p>
    <p>Te invitamos a tu cita de <strong>${escapeHtml(a.service)}</strong> con ${escapeHtml(a.brand)}.</p>
    ${a.description ? `<p>${lines(a.description)}</p>` : ''}
    <p><strong>Cuándo:</strong> ${escapeHtml(formatSlot(a.startsAt))} a ${hour(new Date(a.endsAt))} (hora de Chile)<br>
    <strong>Llega a las ${arrive}</strong>${a.arriveBeforeMin ? `, ${a.arriveBeforeMin} minutos antes` : ''}.<br>
    ${a.address ? `<strong>Dónde:</strong> ${escapeHtml(a.address)}<br>` : ''}
    <strong>Pagado:</strong> ${escapeHtml(formatClp(a.price))}</p>
    ${a.preparation ? `<p><strong>Antes de venir:</strong><br>${lines(a.preparation)}</p>` : ''}
    <p>Adjuntamos la invitación para que la agregues a tu calendario. ¡Te esperamos!</p>
  `
}

export function calendarInvite(a: AppointmentMail) {
  const stamp = (iso: string) => new Date(iso).toISOString().replace(/[-:]|\.\d{3}/g, '')
  const text = (v: string) => v.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1')
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Beauty & Therapy//ES', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `UID:${a.id}@beautyandtherapy`, `DTSTAMP:${stamp(new Date().toISOString())}`,
    `DTSTART:${stamp(a.startsAt)}`, `DTEND:${stamp(a.endsAt)}`,
    `SUMMARY:${text(`${a.service} - ${a.brand}`)}`, `LOCATION:${text(a.address)}`,
    'BEGIN:VALARM', 'TRIGGER:-PT2H', 'ACTION:DISPLAY', 'DESCRIPTION:Tu cita', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n')
}

/** Marca el envío antes de mandar, para que webhook y confirmación no dupliquen el correo. */
async function sendOnce(id: string, column: 'buyer_email_sent_at' | 'seller_email_sent_at', send: () => Promise<{ sent: boolean }>) {
  const { data, error } = await supabaseServer
    .from('appointments')
    .update({ [column]: new Date().toISOString() })
    .eq('id', id)
    .is(column, null)
    .select('id')
  if (error) {
    console.error('appointment email claim failed', { appointmentId: id, column, error })
    return
  }
  if (!data?.length) return
  const result = await send().catch(() => ({ sent: false }))
  // Si falla, se libera para reintentar en el siguiente aviso del pago
  if (!result.sent) {
    const { error: resetError } = await supabaseServer.from('appointments').update({ [column]: null }).eq('id', id)
    if (resetError) console.error('appointment email claim reset failed', { appointmentId: id, column, resetError })
  }
}

async function sellerEmailFor(brandId: string) {
  const { data: brand } = await supabaseServer.from('brands').select('owner_id').eq('id', brandId).maybeSingle()
  if (!brand?.owner_id) return ''
  const { data: cred } = await supabaseServer.from('seller_auth_credentials').select('email').eq('seller_id', brand.owner_id).maybeSingle()
  if (cred?.email) return String(cred.email).trim()
  const { data: profile } = await supabaseServer.from('profiles').select('email').eq('id', brand.owner_id).maybeSingle()
  return String(profile?.email ?? '').trim()
}

export async function sendAppointmentEmails(order: { id: string; buyer_name: string; buyer_email: string }) {
  const { data: rows, error } = await supabaseServer
    .from('appointments')
    .select('id, brand_id, starts_at, ends_at, status, price, services(name, description, preparation, arrive_before_min), brands(brand_name)')
    .eq('order_id', order.id)
    .in('status', ['confirmed', 'conflict'])
  if (error) {
    console.error('appointment emails', error)
    return
  }
  const { data: full } = await supabaseServer.from('orders').select('buyer_phone').eq('id', order.id).maybeSingle()

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const row of (rows ?? []) as any[]) {
    const { data: store } = await supabaseServer.from('brand_booking_settings').select('address').eq('brand_id', row.brand_id).maybeSingle()
    const a: AppointmentMail = {
      id: row.id, startsAt: row.starts_at, endsAt: row.ends_at, price: row.price,
      service: row.services?.name ?? 'Servicio', description: row.services?.description ?? '',
      preparation: row.services?.preparation ?? '', arriveBeforeMin: row.services?.arrive_before_min ?? 10,
      brand: row.brands?.brand_name ?? '', address: store?.address ?? '',
    }
    const conflict = row.status === 'conflict'
    const when = formatSlot(a.startsAt)
    const subjectService = a.service.replace(/\s+/g, ' ').trim().slice(0, 120)

    await sendOnce(a.id, 'buyer_email_sent_at', () =>
      deliverEmail({
        to: order.buyer_email,
        subject: conflict ? 'Recibimos tu pago: hay que cambiar tu hora' : `Tu cita de ${subjectService}: ${when}`,
        html: conflict
          ? `<p>Hola ${escapeHtml(order.buyer_name)}, recibimos tu pago, pero la hora del ${escapeHtml(when)} ya había sido tomada. ${escapeHtml(a.brand)} te contactará para acordar otra hora o devolverte el dinero.</p>`
          : buyerHtml(order.buyer_name, a),
        attachments: conflict ? undefined : [{ filename: 'cita.ics', content: Buffer.from(calendarInvite(a)) }],
        logContext: 'invitación de cita (cliente)',
      })
    )

    const to = await sellerEmailFor(row.brand_id)
    if (!to) continue
    await sendOnce(a.id, 'seller_email_sent_at', () =>
      deliverEmail({
        to,
        subject: conflict ? `Atención: cita sin hora disponible (${subjectService})` : `Nueva cita: ${subjectService}, ${when}`,
        html: `
          <p>${conflict ? '<strong>Entró un pago tardío y la hora ya estaba ocupada. Contacta a la persona.</strong>' : 'Tienes una nueva cita pagada.'}</p>
          <p><strong>${escapeHtml(a.service)}</strong><br>${escapeHtml(when)}<br>${escapeHtml(formatClp(a.price))}</p>
          <p>${escapeHtml(order.buyer_name)}<br>${escapeHtml(order.buyer_email)}<br>${escapeHtml(String(full?.buyer_phone ?? ''))}</p>
          <p>Revísala en tu panel, en Servicios y citas.</p>`,
        logContext: 'nueva cita (vendedor)',
      })
    )
  }
}
