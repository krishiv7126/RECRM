import type { Database } from '@/lib/supabase/types'

type LeadStage = Database['public']['Enums']['lead_stage']

/** Display names for lead stages. The `won` stage is shown as "Booked". */
export const LEAD_STAGE_LABELS: Record<LeadStage, string> = {
  new: 'New',
  contacted: 'Contacted',
  qualified: 'Qualified',
  proposal: 'Proposal',
  site_visit: 'Site Visit',
  re_visit: 'Re-visit',
  won: 'Booked',
  lost: 'Lost',
  archive: 'Archived',
}

/**
 * Stages a user can pick. `lost` goes through "Mark as LOST" (owner approval)
 * instead; `archive` still exists in the enum but is no longer offered.
 */
export const SELECTABLE_LEAD_STAGES = ['new', 'contacted', 'qualified', 'proposal', 'site_visit', 're_visit', 'won'] as const satisfies readonly LeadStage[]

export const LEAD_CATEGORIES = [
  { value: 'ready_to_move', label: 'Ready to move' },
  { value: 'under_construction', label: 'Under construction' },
] as const

export type LeadCategory = (typeof LEAD_CATEGORIES)[number]['value']

export function leadCategoryLabel(value: string | null | undefined) {
  return LEAD_CATEGORIES.find((c) => c.value === value)?.label ?? null
}

type LeadType = Database['public']['Enums']['lead_temperature']

/** Hot / Warm / Cold, picked by the team (leads.lead_type). Null = not set yet. */
export const LEAD_TYPES = [
  { value: 'hot', label: 'Hot' },
  { value: 'warm', label: 'Warm' },
  { value: 'cold', label: 'Cold' },
] as const satisfies readonly { value: LeadType; label: string }[]
