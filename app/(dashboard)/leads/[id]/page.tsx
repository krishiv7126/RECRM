import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { LeadDetail } from '@/components/leads/lead-detail'
import { getLeadById, getLeadFollowUpHistory, getLeadLostRequests, getLeadNextFollowUp } from '@/lib/leads/get-leads-data'

export const metadata: Metadata = { title: 'Lead Details' }

export default async function LeadDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [lead, nextFollowUp, history, lostRequests] = await Promise.all([
    getLeadById(id),
    getLeadNextFollowUp(id),
    getLeadFollowUpHistory(id),
    getLeadLostRequests(id),
  ])
  if (!lead) notFound()

  return <LeadDetail lead={lead} nextFollowUp={nextFollowUp} history={history} lostRequests={lostRequests} />
}
