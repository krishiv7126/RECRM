import { Flame } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { LEAD_TYPES } from '@/lib/leads/lead-fields'
import { TEMPERATURE_STYLES } from '@/lib/leads/temperature'
import { cn } from '@/lib/utils'

/** Hot / Warm / Cold badge. Leads from before types existed show "No type". */
export function LeadTypeBadge({ type, className }: { type: string | null | undefined; className?: string }) {
  const known = LEAD_TYPES.find((t) => t.value === type)
  if (!known) {
    return (
      <Badge variant="outline" className={cn('rounded-full border-dashed text-muted-foreground', className)}>
        No type
      </Badge>
    )
  }
  return (
    <Badge variant="outline" className={cn('rounded-full', TEMPERATURE_STYLES[known.value], className)}>
      {known.value === 'hot' && <Flame className="size-3" />}
      {known.label}
    </Badge>
  )
}

export function LeadTypeSelect({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-foreground">
        Lead type
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
      >
        <option value="">Select…</option>
        {LEAD_TYPES.map((t) => (
          <option key={t.value} value={t.value}>
            {t.label}
          </option>
        ))}
      </select>
    </div>
  )
}

/** Form value ("" = not set) → column value. */
export function toLeadType(value: string) {
  return LEAD_TYPES.find((t) => t.value === value)?.value ?? null
}
