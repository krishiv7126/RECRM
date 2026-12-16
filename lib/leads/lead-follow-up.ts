'use client'

import { createClient } from '@/lib/supabase/client'

/** ISO time → the "YYYY-MM-DDTHH:mm" value a datetime-local input expects, in local time. */
export function toDatetimeLocal(iso: string | null | undefined) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => n.toString().padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Error message for a follow-up time picked in a form, or null when it's usable. */
export function validateFollowUpTime(value: string): string | null {
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return 'Pick a valid follow-up date and time.'
  if (d.getTime() < Date.now() - 60_000) return 'Pick a follow-up date and time in the future.'
  return null
}

/**
 * Sets a lead's next follow-up from the date & time field under Remarks.
 * An open follow-up is moved (and the move recorded, like Reschedule on the
 * Follow-ups page); otherwise a new call follow-up is created for the lead's
 * owner, or for the current user when the owner is outside their reach.
 * Returns an error message, or null on success.
 */
export async function saveLeadFollowUp({
  leadId,
  orgId,
  ownerId,
  dueAt,
  existingId,
  notes,
}: {
  leadId: string
  orgId: string
  ownerId: string | null
  /** datetime-local value */
  dueAt: string
  existingId?: string | null
  notes?: string | null
}): Promise<string | null> {
  const supabase = createClient()
  const due = new Date(dueAt).toISOString()

  if (existingId) {
    const { error } = await supabase.rpc('reschedule_follow_up', { p_follow_up_id: existingId, p_due_at: due })
    return error?.message ?? null
  }

  const insert = (owner: string) =>
    supabase.from('follow_ups').insert({
      org_id: orgId,
      owner_id: owner,
      lead_id: leadId,
      due_at: due,
      type: 'call',
      notes: notes?.trim() || null,
    })

  const { data: me } = await supabase.rpc('fn_current_platform_user_id')
  const myId = (me as string | null) ?? null
  const first = ownerId ?? myId
  if (!first) return 'Could not work out who the follow-up is for.'
  const { error } = await insert(first)
  if (!error) return null
  if (myId && first !== myId) {
    const retry = await insert(myId)
    return retry.error?.message ?? null
  }
  return error.message
}
