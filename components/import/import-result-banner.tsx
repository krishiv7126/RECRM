'use client'

import { AlertCircle, CheckCircle2, TriangleAlert, X } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface ImportResult {
  tone: 'success' | 'warning' | 'error'
  title: string
  /** Row-level notes, e.g. "Row 7 · Asha: Name is empty". */
  details?: string[]
}

const MAX_DETAILS = 6

const TONES = {
  success: { icon: CheckCircle2, className: 'bg-muted/60 text-foreground', iconClass: 'text-emerald-600' },
  warning: { icon: TriangleAlert, className: 'bg-amber-500/10 text-foreground', iconClass: 'text-amber-600' },
  error: { icon: AlertCircle, className: 'bg-destructive/10 text-foreground', iconClass: 'text-destructive' },
} as const

export function ImportResultBanner({ result, onDismiss }: { result: ImportResult; onDismiss: () => void }) {
  const tone = TONES[result.tone]
  const Icon = tone.icon
  const details = result.details ?? []
  return (
    <div role="status" className={cn('flex items-start gap-2.5 rounded-lg px-3 py-2 text-[13px]', tone.className)}>
      <Icon className={cn('mt-0.5 size-3.5 shrink-0', tone.iconClass)} />
      <div className="min-w-0 flex-1">
        <p>{result.title}</p>
        {details.length > 0 && (
          <ul className="mt-1 flex flex-col gap-0.5 text-[12px] text-muted-foreground">
            {details.slice(0, MAX_DETAILS).map((d, i) => (
              <li key={i} className="truncate">
                {d}
              </li>
            ))}
            {details.length > MAX_DETAILS && <li>…and {details.length - MAX_DETAILS} more</li>}
          </ul>
        )}
      </div>
      <button type="button" onClick={onDismiss} aria-label="Dismiss" className="mt-0.5 shrink-0">
        <X className="size-3.5 text-muted-foreground" />
      </button>
    </div>
  )
}
