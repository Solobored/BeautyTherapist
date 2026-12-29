'use client'
import { cn } from '@/lib/utils'

export type ItemType = 'Todo' | 'Productos' | 'Servicios'

export function TypeFilter({ value, onChange }: { value: ItemType; onChange: (v: ItemType) => void }) {
  return (
    <div className="mb-6 grid max-w-md grid-cols-3 gap-1 rounded-full bg-secondary p-1">
      {(['Todo', 'Productos', 'Servicios'] as const).map((type) => (
        <button key={type} type="button" aria-pressed={value === type} onClick={() => onChange(type)}
          className={cn('rounded-full py-2 text-sm font-medium', value === type && 'bg-accent text-accent-foreground')}>
          {type}
        </button>
      ))}
    </div>
  )
}
