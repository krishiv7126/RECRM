/**
 * "What's new" popup content.
 *
 * Each time you ship an update people should hear about, add a new entry at
 * the TOP of this list with a new `id` (the date is fine; add -2, -3 for more
 * than one release a day). Everyone sees the newest entry once, the next time
 * they open the ERP; closing it stores the id on their platform_users row
 * (`whats_new_seen`), so it doesn't come back on any device. Only the newest
 * entry is shown, so someone who missed several updates sees just the latest:
 * write each entry to stand on its own.
 */

export interface WhatsNewEntry {
  /** Unique, never reused. Changing it makes the popup show again for everyone. */
  id: string
  /** Shown under the title, e.g. "16 Dec 2026". */
  date: string
  title: string
  items: { title: string; body: string }[]
}

export const WHATS_NEW: WhatsNewEntry[] = [
  {
    id: '2026-12-22',
    date: '22 Dec 2026',
    title: 'Lost leads, lead types and a clearer Follow-ups page',
    items: [
      {
        title: '“Mark as LOST” replaces Delete',
        body: 'When a team member marks a lead as LOST, the owner is asked to approve it, and the lead stays active until then. Lost leads keep their details and history under the Lost tab.',
      },
      {
        title: 'Hot, Warm or Cold',
        body: 'Pick a type when you add or edit a lead, then filter the Leads list by it. Older leads show “No type” until you set one.',
      },
      {
        title: 'Leads with a future follow-up move to Upcoming',
        body: 'They leave the Leads list and come back on the follow-up day. You can still find them any time with search.',
      },
      {
        title: 'Follow-ups: Today, Upcoming and Pending',
        body: 'Pending now means overdue. Use “Add follow-up” in Today or Pending to save your notes and the next date. Notes are kept in the lead’s follow-up history.',
      },
    ],
  },
  {
    id: '2026-12-16',
    date: '16 Dec 2026',
    title: 'Fuller lead imports and follow-up dates',
    items: [
      {
        title: 'Imports keep every column',
        body: 'When you import leads from CSV or Excel, columns the ERP has no field for (sales person, visit status, a second email…) are now saved on the lead. Open a lead to see them under “Imported details”.',
      },
      {
        title: 'Set a follow-up while adding a lead',
        body: 'There is a new “Follow-up date & time” field under Remarks on the New Lead form and the lead page. It adds a call follow-up to your Follow-ups page, or moves the open one.',
      },
    ],
  },
]

export const LATEST_WHATS_NEW: WhatsNewEntry | undefined = WHATS_NEW[0]
