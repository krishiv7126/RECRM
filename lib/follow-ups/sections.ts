import { istDayDiff } from '@/lib/ist'

export type FollowUpSection = 'today' | 'upcoming' | 'pending'

/**
 * The one section an open follow-up belongs to, by its India calendar date.
 * Null once it's completed.
 */
export function followUpSection(f: { status: string; due_at: string }): FollowUpSection | null {
  if (f.status === 'done') return null
  const diff = istDayDiff(f.due_at)
  return diff === 0 ? 'today' : diff > 0 ? 'upcoming' : 'pending'
}

/** Nearest first, except Pending, which shows the most recent date first. */
export function compareInSection(section: FollowUpSection) {
  return (a: { due_at: string }, b: { due_at: string }) => {
    const byDate = new Date(a.due_at).getTime() - new Date(b.due_at).getTime()
    return section === 'pending' ? -byDate : byDate
  }
}
