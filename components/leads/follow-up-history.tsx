import { CalendarClock, Check, MessageSquareText } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import type { FollowUpHistoryItem } from '@/lib/leads/get-leads-data'

const KINDS = {
  entry: { icon: MessageSquareText, label: 'Follow-up taken' },
  moved: { icon: CalendarClock, label: 'Follow-up moved' },
  done: { icon: Check, label: 'Marked complete' },
}

function formatWhen(iso: string) {
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  })
}

export function FollowUpHistory({ items }: { items: FollowUpHistoryItem[] }) {
  return (
    <Card className="rounded-2xl border-border shadow-sm">
      <CardContent className="flex flex-col gap-4 p-5">
        <h2 className="font-heading text-sm font-bold text-foreground">Follow-up history</h2>
        {items.length === 0 && <p className="text-[13px] text-muted-foreground">No follow-ups taken yet.</p>}
        {items.map((item) => {
          const { icon: Icon, label } = KINDS[item.kind]
          return (
            <div key={`${item.kind}-${item.id}`} className="flex gap-3">
              <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Icon className="size-3.5" />
              </div>
              <div className="flex min-w-0 flex-col gap-0.5">
                <p className="text-[12px] text-muted-foreground">
                  <span className="font-medium text-foreground">{label}</span>
                  {item.by && ` · ${item.by}`} · {formatWhen(item.at)}
                </p>
                {item.notes && <p className="whitespace-pre-wrap break-words text-sm text-foreground">{item.notes}</p>}
                {item.next_due_at && (
                  <p className="text-[12px] text-muted-foreground">
                    {item.kind === 'moved' ? 'New date' : 'Next follow-up'}: {formatWhen(item.next_due_at)}
                  </p>
                )}
              </div>
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}
