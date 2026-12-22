import { createClient } from '@/lib/supabase/server'

export async function getLeadsData() {
  const supabase = await createClient()
  const [{ data }, { data: followUps }, { data: visits }, { data: lostRequests }] = await Promise.all([
    supabase
      .from('leads')
      .select('*, owner:platform_users!leads_owner_id_fkey(full_name)')
      .order('created_at', { ascending: false }),
    supabase
      .from('follow_ups')
      .select('lead_id, due_at')
      .neq('status', 'done')
      .not('lead_id', 'is', null)
      .order('due_at', { ascending: true }),
    supabase.from('site_visits').select('lead_id').eq('status', 'scheduled').not('lead_id', 'is', null),
    supabase.from('lead_lost_requests').select('lead_id').eq('status', 'pending'),
  ])

  // A lead's next follow-up is its earliest open one.
  const nextFollowUp = new Map<string, string>()
  for (const f of followUps ?? []) if (f.lead_id && !nextFollowUp.has(f.lead_id)) nextFollowUp.set(f.lead_id, f.due_at)
  const visitIds = new Set((visits ?? []).map((v) => v.lead_id))
  const lostPendingIds = new Set((lostRequests ?? []).map((r) => r.lead_id))

  return (data ?? []).map((l) => ({
    ...l,
    next_follow_up_at: nextFollowUp.get(l.id) ?? null,
    has_visit: visitIds.has(l.id),
    lost_pending: lostPendingIds.has(l.id),
  }))
}

export async function getLeadById(id: string) {
  const supabase = await createClient()
  const { data } = await supabase
    .from('leads')
    .select('*, owner:platform_users!leads_owner_id_fkey(full_name)')
    .eq('id', id)
    .single()

  return data
}

/** The lead's next open follow-up (pending or missed), if any. */
export async function getLeadNextFollowUp(leadId: string) {
  const supabase = await createClient()
  const { data } = await supabase
    .from('follow_ups')
    .select('id, due_at')
    .eq('lead_id', leadId)
    .in('status', ['pending', 'missed'])
    .order('due_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  return data
}

/** Lost requests for a lead, newest first. */
export async function getLeadLostRequests(leadId: string) {
  const supabase = await createClient()
  const { data } = await supabase
    .from('lead_lost_requests')
    .select('id, status, reason, created_at, decided_at, requester:platform_users!lead_lost_requests_requested_by_fkey(full_name)')
    .eq('lead_id', leadId)
    .order('created_at', { ascending: false })
  return data ?? []
}

/**
 * Everything that happened on a lead's follow-ups, newest first: logged
 * entries, moves, and follow-ups completed without an entry.
 */
export async function getLeadFollowUpHistory(leadId: string) {
  const supabase = await createClient()
  const [{ data: entries }, { data: moves }, { data: done }] = await Promise.all([
    supabase
      .from('follow_up_entries')
      .select('id, follow_up_id, notes, next_due_at, created_at, by:platform_users!follow_up_entries_created_by_fkey(full_name)')
      .eq('lead_id', leadId),
    supabase
      .from('follow_up_reschedules')
      .select('id, new_due_at, reason, created_at, follow_up:follow_ups!inner(lead_id), by:platform_users!follow_up_reschedules_rescheduled_by_fkey(full_name)')
      .eq('follow_up.lead_id', leadId),
    supabase
      .from('follow_ups')
      .select('id, notes, due_at, completed_at, updated_at, owner:platform_users!follow_ups_owner_id_fkey(full_name)')
      .eq('lead_id', leadId)
      .eq('status', 'done'),
  ])

  const logged = new Set((entries ?? []).map((e) => e.follow_up_id))
  return [
    ...(entries ?? []).map((e) => ({
      id: e.id, kind: 'entry' as const, at: e.created_at, by: e.by?.full_name ?? null, notes: e.notes as string | null, next_due_at: e.next_due_at,
    })),
    ...(moves ?? []).map((m) => ({
      id: m.id, kind: 'moved' as const, at: m.created_at, by: m.by?.full_name ?? null, notes: m.reason, next_due_at: m.new_due_at as string | null,
    })),
    ...(done ?? [])
      .filter((f) => !logged.has(f.id))
      .map((f) => ({
        id: f.id, kind: 'done' as const, at: f.completed_at ?? f.updated_at, by: f.owner?.full_name ?? null, notes: f.notes, next_due_at: null as string | null,
      })),
  ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
}

export type FollowUpHistoryItem = Awaited<ReturnType<typeof getLeadFollowUpHistory>>[number]
export type LeadLostRequest = Awaited<ReturnType<typeof getLeadLostRequests>>[number]
export type LeadWithOwner = NonNullable<Awaited<ReturnType<typeof getLeadById>>>
