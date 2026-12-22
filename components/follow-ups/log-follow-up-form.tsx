'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { formatDueLabel, fromIstInput } from '@/lib/ist'
import { validateFollowUpTime } from '@/lib/leads/lead-follow-up'
import { createClient } from '@/lib/supabase/client'
import type { Database } from '@/lib/supabase/types'

type FollowUpRow = Database['public']['Tables']['follow_ups']['Row']

/**
 * What happened on a follow-up, and when the next one is. Saving stores the
 * notes in the history, completes this follow-up and sets the next (all in
 * log_follow_up, so it can't half-save).
 */
export function LogFollowUpForm({
  followUpId,
  onCancel,
  onSaved,
}: {
  followUpId: string
  onCancel: () => void
  onSaved: (next: FollowUpRow) => void
}) {
  const [notes, setNotes] = useState('')
  const [nextAt, setNextAt] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const problem = !notes.trim() ? 'Add follow-up notes.' : validateFollowUpTime(nextAt)
    if (problem) {
      setError(problem)
      return
    }
    setSaving(true)
    setError(null)
    const { data, error: rpcErr } = await createClient().rpc('log_follow_up', {
      p_follow_up_id: followUpId,
      p_notes: notes.trim(),
      p_next_due_at: fromIstInput(nextAt).toISOString(),
    })
    setSaving(false)
    if (rpcErr || !data) {
      setError(rpcErr?.message ?? 'Could not save the follow-up.')
      return
    }
    toast.success(`Follow-up saved. Next: ${formatDueLabel(data.due_at)}`)
    onSaved(data)
  }

  return (
    <form onSubmit={handleSubmit} className="flex w-full basis-full flex-col gap-3 border-t border-border pt-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_220px]">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`log_notes_${followUpId}`} className="text-sm font-medium text-foreground">
            Follow-up notes <span className="text-destructive">*</span>
          </label>
          <Textarea
            id={`log_notes_${followUpId}`}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="What was discussed…"
            autoFocus
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`log_next_${followUpId}`} className="text-sm font-medium text-foreground">
            Next follow-up date <span className="text-destructive">*</span>
          </label>
          <Input id={`log_next_${followUpId}`} type="datetime-local" value={nextAt} onChange={(e) => setNextAt(e.target.value)} />
        </div>
      </div>
      {error && <p className="text-[13px] text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={saving}>
          {saving && <Loader2 className="animate-spin" data-icon="inline-start" />}
          Save follow-up
        </Button>
      </div>
    </form>
  )
}
