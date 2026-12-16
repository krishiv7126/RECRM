'use client'

import { useEffect, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { createClient } from '@/lib/supabase/client'
import type { WhatsNewEntry } from '@/lib/whats-new'

const SEEN_KEY = 'recrm:whats-new-seen'

/**
 * Shown once per person after an update (see lib/whats-new.ts). The server
 * only renders this when the user's `whats_new_seen` is behind; closing it
 * in any way records the entry as seen.
 */
export function WhatsNewDialog({ entry, platformUserId }: { entry: WhatsNewEntry; platformUserId: string }) {
  const [open, setOpen] = useState(false)

  // Opened after mount, and skipped if this browser already closed this entry
  // (covers the moment before the saved id reaches the server-rendered layout).
  useEffect(() => {
    if (localStorage.getItem(SEEN_KEY) !== `${platformUserId}:${entry.id}`) setOpen(true)
  }, [entry.id, platformUserId])

  function markSeen() {
    localStorage.setItem(SEEN_KEY, `${platformUserId}:${entry.id}`)
    // Fire-and-forget: if the write fails, the worst case is seeing it once more.
    // (A Supabase query only runs once it is awaited or .then()-ed.)
    createClient()
      .from('platform_users')
      .update({ whats_new_seen: entry.id })
      .eq('id', platformUserId)
      .then(({ error }) => {
        if (error) console.error('Could not save What’s new as seen:', error.message)
      })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) markSeen()
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <div className="mb-1 flex items-center gap-2 text-[12px] font-medium text-primary">
            <Sparkles className="size-3.5" />
            What’s new · {entry.date}
          </div>
          <DialogTitle>{entry.title}</DialogTitle>
          <DialogDescription>Here’s what changed since you were last here.</DialogDescription>
        </DialogHeader>

        <ul className="flex flex-col gap-3">
          {entry.items.map((item) => (
            <li key={item.title} className="rounded-xl border border-border p-3">
              <p className="text-sm font-medium text-foreground">{item.title}</p>
              <p className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">{item.body}</p>
            </li>
          ))}
        </ul>

        <div className="mt-5 flex justify-end">
          <Button
            onClick={() => {
              setOpen(false)
              markSeen()
            }}
          >
            Got it
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
