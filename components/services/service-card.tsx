'use client'
import Image from 'next/image'
import Link from 'next/link'
import { CalendarPlus, Clock } from 'lucide-react'
import type { Service } from '@/lib/services'
import { cn, formatClp } from '@/lib/utils'

/** Mismo diseño que ProductCard; el botón redondo abre la agenda. */
export function ServiceCard({ service, compact = false }: { service: Service; compact?: boolean }) {
  return (
    <Link href={`/services/${service.id}`} className="group">
      <div className={cn('overflow-hidden rounded-2xl border border-border/50 bg-card shadow-sm transition-all duration-300 group-hover:-translate-y-1 hover:shadow-md', compact && 'rounded-lg')}>
        <div className="relative aspect-square overflow-hidden bg-muted">
          <Image src={service.imageUrl} alt={service.name} fill className="object-cover transition-transform duration-500 group-hover:scale-105" sizes="(min-width: 1280px) 25vw, (min-width: 640px) 33vw, 100vw" />
          <span
            aria-label="Reservar hora"
            className={cn('absolute flex items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm', compact ? 'bottom-2 right-2 size-8' : 'bottom-3 right-3 size-11')}
          >
            <CalendarPlus className={compact ? 'size-4' : 'size-5'} />
          </span>
        </div>
        <div className={cn('p-4', compact && 'p-1')}>
          {!compact && <p className="mb-1 text-xs font-medium uppercase tracking-wide text-accent">{service.brand}</p>}
          <h3 className={cn('line-clamp-2 font-medium text-foreground', compact ? 'min-h-8 text-sm leading-4' : 'min-h-10 text-[0.9rem] leading-5')}>{service.name}</h3>
          <div className={cn('mt-2 flex flex-wrap items-center justify-between gap-x-1.5', compact && 'mt-1')}>
            <span className={cn('font-semibold text-foreground', compact && 'text-sm')}>{formatClp(service.price)}</span>
            <span className={cn('flex items-center gap-1 text-muted-foreground', compact ? 'text-[10px]' : 'text-xs')}>
              <Clock className="size-3" />{service.durationMin} min
            </span>
          </div>
        </div>
      </div>
    </Link>
  )
}
