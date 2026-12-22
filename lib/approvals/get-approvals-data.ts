import { createClient } from '@/lib/supabase/server'

const LOST_SELECT =
  'id, status, reason, previous_stage, created_at, decided_at, lead:leads(id, full_name, phone), requester:platform_users!lead_lost_requests_requested_by_fkey(full_name)'

export async function getApprovalsData() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null

  const { data: me } = await supabase.from('platform_users').select('id, role, org_id').eq('auth_user_id', user.id).single()
  if (!me) return null

  if (me.role !== 'admin' && me.role !== 'super_admin' && me.role !== 'manager') {
    return { role: me.role, pending: [], decided: [], lostPending: [], lostDecided: [] }
  }

  // RLS (login_queue_select) already scopes this: admins see their org's
  // requests, managers see their direct reports' — no explicit filter needed.
  // A manager's own requests are visible to them too, so leave those out.
  const isOwner = me.role === 'admin' || me.role === 'super_admin'
  const [{ data: pending }, { data: decided }, lostPending, lostDecided] = await Promise.all([
    supabase
      .from('login_approval_queue')
      .select('id, device_id, status, requested_at, decided_at, is_second_device, platform_user:platform_users!login_approval_queue_platform_user_id_fkey(id, full_name, username, role)')
      .eq('status', 'pending')
      .neq('platform_user_id', me.id)
      .order('requested_at', { ascending: true }),
    supabase
      .from('login_approval_queue')
      .select('id, device_id, status, requested_at, decided_at, is_second_device, platform_user:platform_users!login_approval_queue_platform_user_id_fkey(id, full_name, username, role)')
      .neq('status', 'pending')
      .neq('platform_user_id', me.id)
      .order('decided_at', { ascending: false })
      .limit(20),
    // Lost leads are the owner's call only; managers don't get this list.
    isOwner
      ? supabase.from('lead_lost_requests').select(LOST_SELECT).eq('status', 'pending').order('created_at', { ascending: true })
      : null,
    isOwner
      ? supabase
          .from('lead_lost_requests')
          .select(LOST_SELECT)
          .neq('status', 'pending')
          .neq('requested_by', me.id)
          .order('decided_at', { ascending: false })
          .limit(20)
      : null,
  ])

  return {
    role: me.role,
    pending: pending ?? [],
    decided: decided ?? [],
    lostPending: lostPending?.data ?? [],
    lostDecided: lostDecided?.data ?? [],
  }
}

export type ApprovalsData = NonNullable<Awaited<ReturnType<typeof getApprovalsData>>>
export type ApprovalRow = ApprovalsData['pending'][number]
export type LostRequestRow = ApprovalsData['lostPending'][number]
