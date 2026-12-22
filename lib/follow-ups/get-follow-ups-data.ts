import { createClient } from '@/lib/supabase/server'
import { fromIstInput, istDateKey } from '@/lib/ist'

const FOLLOW_UP_SELECT =
  '*, lead:leads(full_name, phone, stage, lead_type), customer:customers(full_name), deal:deals(code, title), owner:platform_users!follow_ups_owner_id_fkey(full_name)'

export async function getFollowUpsData() {
  const supabase = await createClient()
  const startOfToday = fromIstInput(`${istDateKey(Date.now())}T00:00`).toISOString()
  // Open follow-ups plus today's completions (the Complete tab is a daily
  // log), queried apart so a growing history can't crowd out open ones.
  const [{ data: open }, { data: done }] = await Promise.all([
    supabase.from('follow_ups').select(FOLLOW_UP_SELECT).neq('status', 'done').order('due_at', { ascending: true }),
    supabase
      .from('follow_ups')
      .select(FOLLOW_UP_SELECT)
      .eq('status', 'done')
      .gte('completed_at', startOfToday)
      .order('completed_at', { ascending: false }),
  ])

  // Lost leads leave the follow-up lists; their follow-ups are kept as history.
  return [...(open ?? []).filter((f) => f.lead?.stage !== 'lost'), ...(done ?? [])]
}

export async function getFollowUpFormOptions() {
  const supabase = await createClient()
  const [{ data: leads }, { data: customers }, { data: deals }, { data: owners }] = await Promise.all([
    supabase.from('leads').select('id, full_name').neq('stage', 'lost').order('full_name'),
    supabase.from('customers').select('id, full_name').order('full_name'),
    supabase.from('deals').select('id, code, title').order('code'),
    supabase.from('platform_users').select('id, full_name').order('full_name'),
  ])

  return {
    leads: leads ?? [],
    customers: customers ?? [],
    deals: deals ?? [],
    owners: owners ?? [],
  }
}

export type FollowUpWithRelations = Awaited<ReturnType<typeof getFollowUpsData>>[number]
