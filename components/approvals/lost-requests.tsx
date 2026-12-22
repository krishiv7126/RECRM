'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Check, Loader2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import { LEAD_STAGE_LABELS } from '@/lib/leads/lead-fields'
import { cn } from '@/lib/utils'
import type { LostRequestRow } from '@/lib/approvals/get-approvals-data'

function formatWhen(iso: string) {
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
}

/** Leads the team wants to mark as LOST, for the owner to approve or reject. */
export function LostRequests({ pending, decided }: { pending: LostRequestRow[]; decided: LostRequestRow[] }) {
  const router = useRouter()
  const [deciding, setDeciding] = useState<string | null>(null)
  // Hidden at once; the refreshed page then drops them from `pending` too.
  const [settled, setSettled] = useState<string[]>([])
  const open = pending.filter((r) => !settled.includes(r.id))

  async function decide(row: LostRequestRow, decision: 'approved' | 'rejected') {
    setDeciding(row.id)
    const { error } = await createClient().rpc('decide_lead_lost_request', { p_request_id: row.id, p_decision: decision })
    setDeciding(null)
    if (error) {
      toast.error(error.message)
      router.refresh()
      return
    }
    setSettled((prev) => [...prev, row.id])
    const name = row.lead?.full_name ?? 'Lead'
    toast.success(decision === 'approved' ? `${name} moved to Lost` : `${name} stays active`)
    router.refresh()
  }

  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-heading text-sm font-bold uppercase tracking-wide text-muted-foreground">Lost leads</h2>
      {open.length === 0 && (
        <p className="rounded-2xl bg-card px-4 py-6 text-center text-[13px] text-muted-foreground ring-1 ring-border">
          No leads waiting to be marked as lost.
        </p>
      )}
      {open.map((row) => (
        <div key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl bg-card px-4 py-3.5 ring-1 ring-border">
          <div className="flex min-w-48 flex-1 flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <Link href={`/leads/${row.lead?.id}`} className="truncate font-medium text-foreground hover:underline">
                {row.lead?.full_name ?? 'Unknown'}
              </Link>
              <Badge variant="outline" className="rounded-full">
                {LEAD_STAGE_LABELS[row.previous_stage]}
              </Badge>
            </div>
            <span className="text-[12px] text-muted-foreground">
              Requested by {row.requester?.full_name ?? 'Unknown'} · {formatWhen(row.created_at)}
            </span>
            {row.reason && <span className="break-words text-[13px] text-foreground/80">“{row.reason}”</span>}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="outline" size="sm" disabled={deciding === row.id} onClick={() => decide(row, 'rejected')}>
              <X data-icon="inline-start" />
              Reject
            </Button>
            <Button
              size="sm"
              className="bg-foreground text-background hover:bg-foreground/85"
              disabled={deciding === row.id}
              onClick={() => decide(row, 'approved')}
            >
              {deciding === row.id ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Check data-icon="inline-start" />}
              Approve
            </Button>
          </div>
        </div>
      ))}
      {decided.length > 0 && (
        <details className="rounded-2xl bg-card px-4 py-3 text-[13px] ring-1 ring-border">
          <summary className="cursor-pointer font-medium text-foreground">Recent lost decisions</summary>
          <ul className="mt-2 flex flex-col gap-2">
            {decided.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center gap-2 text-muted-foreground">
                <Link href={`/leads/${row.lead?.id}`} className="font-medium text-foreground hover:underline">
                  {row.lead?.full_name ?? 'Unknown'}
                </Link>
                <Badge
                  variant="outline"
                  className={cn('rounded-full', row.status === 'approved' ? 'bg-success/15 text-success' : 'bg-destructive/10 text-destructive')}
                >
                  {row.status}
                </Badge>
                {row.requester?.full_name} · {row.decided_at && formatWhen(row.decided_at)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
