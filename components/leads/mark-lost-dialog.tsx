'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useRole } from '@/lib/role-context'
import { createClient } from '@/lib/supabase/client'

/**
 * Marks a lead as LOST. For the owner (admin) it moves straight to Lost; for
 * anyone else it files a request the owner approves on the Approvals page.
 * mark_lead_lost decides which on the server; the role here only sets the copy.
 */
export function MarkLostDialog({
  lead,
  onOpenChange,
  onMarked,
}: {
  lead: { id: string; full_name: string } | null
  onOpenChange: (open: boolean) => void
  onMarked?: (result: 'lost' | 'pending') => void
}) {
  const router = useRouter()
  const role = useRole()
  const isOwner = role === 'admin' || role === 'super_admin'
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!lead) return
    setReason('')
    setError(null)
  }, [lead])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!lead) return
    setSubmitting(true)
    setError(null)
    const { data, error: rpcErr } = await createClient().rpc('mark_lead_lost', {
      p_lead_id: lead.id,
      p_reason: reason.trim() || undefined,
    })
    setSubmitting(false)
    if (rpcErr) {
      setError(rpcErr.message)
      return
    }
    const result = data === 'lost' ? 'lost' : 'pending'
    toast.success(result === 'lost' ? `${lead.full_name} moved to Lost` : 'Sent to the owner for approval')
    onMarked?.(result)
    onOpenChange(false)
    router.refresh()
  }

  return (
    <Dialog open={!!lead} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mark as LOST?</DialogTitle>
          <DialogDescription>
            {isOwner
              ? `${lead?.full_name ?? 'This lead'} moves to Lost and leaves the active leads and follow-ups. Its details and history are kept.`
              : `This asks the owner to approve moving ${lead?.full_name ?? 'this lead'} to Lost. The lead stays active until then.`}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="lost_reason" className="text-sm font-medium text-foreground">
              Reason <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Textarea
              id="lost_reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Bought elsewhere, budget too low"
            />
          </div>
          {error && <p className="text-[13px] text-destructive">{error}</p>}
          <div className="mt-1 flex justify-end gap-2">
            <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
            <Button type="submit" variant="destructive" disabled={submitting}>
              {submitting && <Loader2 className="animate-spin" data-icon="inline-start" />}
              {isOwner ? 'Mark as LOST' : 'Request approval'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
