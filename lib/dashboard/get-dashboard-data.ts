import { createClient } from '@/lib/supabase/server'
import { slugifySource } from '@/lib/dashboard-metrics'
import { followUpSection } from '@/lib/follow-ups/sections'
import { deriveTemperature } from '@/lib/leads/temperature'

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

type Direction = 'up' | 'down'

function pctDelta(current: number, prev: number, asCount = false): { value: number; direction: Direction } {
  if (prev === 0) return { value: current > 0 ? 100 : 0, direction: current >= 0 ? 'up' : 'down' }
  const diff = current - prev
  return {
    value: asCount ? Math.abs(diff) : Number(Math.abs((diff / prev) * 100).toFixed(1)),
    direction: diff >= 0 ? 'up' : 'down',
  }
}

export async function getDashboardData() {
  const supabase = await createClient()

  const [{ data: leads }, { data: deals }, { data: siteVisits }, { data: followUps }, { data: allFollowUpRows }] =
    await Promise.all([
      supabase.from('leads').select('id, source, stage, ai_score, full_name, created_at, owner:platform_users!leads_owner_id_fkey(full_name)'),
      supabase.from('deals').select('id, title, stage, value, closed_at, created_at'),
      supabase.from('site_visits').select('id, scheduled_at'),
      supabase
        .from('follow_ups')
        .select(
          'id, type, status, due_at, lead:leads(id, full_name, stage), customer:customers(id, full_name), owner:platform_users!follow_ups_owner_id_fkey(full_name)',
        )
        .neq('status', 'done')
        .order('due_at', { ascending: true }),
      supabase.from('follow_ups').select('status, due_at, lead:leads(stage), owner:platform_users!follow_ups_owner_id_fkey(full_name)'),
    ])

  const allLeads = leads ?? []
  const allDeals = deals ?? []
  const allVisits = siteVisits ?? []
  const now = new Date()
  const today = startOfDay(now)
  const weekAgo = new Date(today)
  weekAgo.setDate(weekAgo.getDate() - 7)
  const twoWeeksAgo = new Date(today)
  twoWeeksAgo.setDate(twoWeeksAgo.getDate() - 14)
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)

  const totalLeads = allLeads.length
  const activeDealsList = allDeals.filter((d) => d.stage !== 'booked' && d.stage !== 'lost')
  const activeDeals = activeDealsList.length

  const bookedInMonth = (year: number, month: number) =>
    allDeals
      .filter((d) => d.stage === 'booked' && d.closed_at)
      .filter((d) => {
        const c = new Date(d.closed_at as string)
        return c.getFullYear() === year && c.getMonth() === month
      })
      .reduce((sum, d) => sum + (d.value ?? 0), 0)

  const revenueMtd = bookedInMonth(now.getFullYear(), now.getMonth())
  const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const revenueLastMonth = bookedInMonth(lastMonth.getFullYear(), lastMonth.getMonth())

  const visitsToday = allVisits.filter((v) => startOfDay(new Date(v.scheduled_at)).getTime() === today.getTime()).length
  const visitsYesterday = allVisits.filter((v) => startOfDay(new Date(v.scheduled_at)).getTime() === yesterday.getTime()).length

  const leadsThisWeek = allLeads.filter((l) => new Date(l.created_at) >= weekAgo).length
  const leadsPrevWeek = allLeads.filter((l) => new Date(l.created_at) >= twoWeeksAgo && new Date(l.created_at) < weekAgo).length

  const dealsThisWeek = allDeals.filter((d) => new Date(d.created_at) >= weekAgo).length
  const dealsPrevWeek = allDeals.filter((d) => new Date(d.created_at) >= twoWeeksAgo && new Date(d.created_at) < weekAgo).length

  const hotLeads = allLeads
    .filter((l) => deriveTemperature(l.ai_score) === 'hot' && !['won', 'lost', 'archive'].includes(l.stage))
    .sort((a, b) => (b.ai_score ?? 0) - (a.ai_score ?? 0))

  const activePipelineValue = activeDealsList.reduce((sum, d) => sum + (d.value ?? 0), 0)
  const biggestActiveDeal = [...activeDealsList].sort((a, b) => (b.value ?? 0) - (a.value ?? 0))[0] ?? null

  const sourceCounts = new Map<string, number>()
  for (const l of allLeads) {
    const key = l.source ?? 'Unknown'
    sourceCounts.set(key, (sourceCounts.get(key) ?? 0) + 1)
  }
  const leadSourceBreakdown = Array.from(sourceCounts.entries())
    .map(([source, count]) => ({ source, slug: slugifySource(source), count }))
    .sort((a, b) => b.count - a.count)

  // Priority queue -- the action items dashboard, not just KPIs. Each list is
  // capped so the cards stay glanceable; "View all" links go to the full,
  // filterable page. This same query is org-wide for admin (via RLS) and
  // self-scoped for individual contributors, so one component serves both.
  // Follow-ups of lost leads are history, not work. Same sections as the
  // Follow-ups page (Overdue = its Pending section).
  const allFollowUps = (followUps ?? []).filter((f) => f.lead?.stage !== 'lost')
  const overdueFollowUps = allFollowUps
    .filter((f) => followUpSection(f) === 'pending')
    .reverse()
    .slice(0, 8)
  const dueTodayFollowUps = allFollowUps.filter((f) => followUpSection(f) === 'today').slice(0, 8)

  const hotLeadsToContact = allLeads
    .filter((l) => deriveTemperature(l.ai_score) === 'hot' && ['new', 'contacted', 'qualified'].includes(l.stage))
    .sort((a, b) => (b.ai_score ?? 0) - (a.ai_score ?? 0))
    .slice(0, 8)

  const freshLeads = allLeads
    .filter((l) => l.stage === 'new')
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, 8)

  // Follow-ups per owner, split by where each one stands -- feeds the
  // dashboard's stacked bar chart.
  const ownerFollowUps = new Map<string, { owner: string; overdue: number; pending: number; done: number }>()
  for (const f of allFollowUpRows ?? []) {
    if (f.status !== 'done' && f.lead?.stage === 'lost') continue
    const owner = f.owner?.full_name ?? 'Unassigned'
    const row = ownerFollowUps.get(owner) ?? { owner, overdue: 0, pending: 0, done: 0 }
    if (f.status === 'done') row.done++
    else if (followUpSection(f) === 'pending') row.overdue++
    else row.pending++
    ownerFollowUps.set(owner, row)
  }
  const followUpsByOwner = Array.from(ownerFollowUps.values()).sort(
    (a, b) => b.overdue + b.pending + b.done - (a.overdue + a.pending + a.done),
  )

  return {
    totalLeads,
    activeDeals,
    revenueMtd,
    visitsToday,
    kpiDeltas: {
      leads: pctDelta(leadsThisWeek, leadsPrevWeek),
      deals: pctDelta(dealsThisWeek, dealsPrevWeek),
      revenue: pctDelta(revenueMtd, revenueLastMonth),
      visits: pctDelta(visitsToday, visitsYesterday, true),
    },
    topHotLead: hotLeads[0] ?? null,
    hotLeadsCount: hotLeads.length,
    biggestActiveDeal,
    activePipelineValue,
    leadSourceBreakdown,
    followUpsByOwner,
    priorityQueue: {
      overdueFollowUps,
      dueTodayFollowUps,
      hotLeadsToContact,
      freshLeads,
    },
  }
}
