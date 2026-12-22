import type { Metadata } from 'next'
import { ApprovalsList } from '@/components/approvals/approvals-list'
import { LostRequests } from '@/components/approvals/lost-requests'
import { getApprovalsData } from '@/lib/approvals/get-approvals-data'

export const metadata: Metadata = { title: 'Approvals' }

export default async function ApprovalsPage() {
  const data = await getApprovalsData()

  if (!data) {
    return (
      <div className="flex min-h-[calc(100vh-8rem)] items-center justify-center text-muted-foreground">
        Could not load your account.
      </div>
    )
  }

  if (data.role !== 'admin' && data.role !== 'super_admin' && data.role !== 'manager') {
    return (
      <div className="flex min-h-[calc(100vh-8rem)] items-center justify-center text-muted-foreground">
        Only admins and managers can view approvals.
      </div>
    )
  }

  const isOwner = data.role !== 'manager'

  return (
    <ApprovalsList initialPending={data.pending} initialDecided={data.decided}>
      {isOwner && <LostRequests pending={data.lostPending} decided={data.lostDecided} />}
    </ApprovalsList>
  )
}
