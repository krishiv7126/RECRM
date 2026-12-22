'use client'

import { fromIstInput } from '@/lib/ist'
import { createClient } from '@/lib/supabase/client'

/** Error message for a follow-up time picked in a form (India time), or null when it's usable. */
export function validateFollowUpTime(value: string): string | null {
  const d = fromIstInput(value)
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
  dueAt,
  notes,
}: {
  leadId: string
  /** datetime-local value, India time */
  dueAt: string
  /** Only used when a new follow-up is created. */
  notes?: string | null
}): Promise<string | null> {
  const { error } = await createClient().rpc('set_lead_next_follow_up', {
    p_lead_id: leadId,
    p_due_at: fromIstInput(dueAt).toISOString(),
    p_notes: notes?.trim() || undefined,
  })
  return error?.message ?? null
}
