'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft, ArrowLeftRight, Check, Loader2, Mail, Phone as PhoneIcon, Repeat, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { WhatsAppChatButton } from '@/components/whatsapp/whatsapp-chat-button'
import { PageHeader } from '@/components/dashboard/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { useConfirm } from '@/components/ui/use-confirm'
import { createClient } from '@/lib/supabase/client'
import { autoScoreLead } from '@/lib/leads/auto-score'
import { sanitizeDigits } from '@/lib/sanitize-number-input'
import type { FollowUpHistoryItem, LeadLostRequest, LeadWithOwner } from '@/lib/leads/get-leads-data'
import { CP_SOURCE, LEAD_SOURCES, REFERRAL_SOURCE } from '@/lib/leads/cp-source'
import { ChannelPartnerField, validateChannelPartner, type ChannelPartner } from '@/components/leads/channel-partner-field'
import { ReferenceField, validateReference, type ReferenceValue } from '@/components/leads/reference-field'
import { DuplicatePhoneNotice } from '@/components/leads/duplicate-phone-notice'
import { useDuplicatePhoneCheck } from '@/lib/leads/use-duplicate-phone-check'
import { TransferLeadDialog } from '@/components/leads/transfer-lead-dialog'
import { FollowUpHistory } from '@/components/leads/follow-up-history'
import { LeadTypeBadge, LeadTypeSelect, toLeadType } from '@/components/leads/lead-type'
import { MarkLostDialog } from '@/components/leads/mark-lost-dialog'
import { useRole } from '@/lib/role-context'
import { LEAD_CATEGORIES, LEAD_STAGE_LABELS, SELECTABLE_LEAD_STAGES } from '@/lib/leads/lead-fields'
import { saveLeadFollowUp, validateFollowUpTime } from '@/lib/leads/lead-follow-up'
import { fromIstInput, istDayDiff, toIstInput } from '@/lib/ist'

/** Columns kept from an imported sheet that have no lead field of their own. */
function extraFieldEntries(value: unknown): [string, string][] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
    .map(([k, v]) => [k, String(v)])
}

export function LeadDetail({
  lead,
  nextFollowUp,
  history,
  lostRequests,
}: {
  lead: LeadWithOwner
  nextFollowUp?: { id: string; due_at: string } | null
  history: FollowUpHistoryItem[]
  lostRequests: LeadLostRequest[]
}) {
  const router = useRouter()
  const [fullName, setFullName] = useState(lead.full_name)
  const [phone, setPhone] = useState(lead.phone ?? '')
  const [email, setEmail] = useState(lead.email ?? '')
  const [source, setSource] = useState(lead.source ?? '')
  const [stage, setStage] = useState(lead.stage)
  const [budget, setBudget] = useState((lead.budget_max ?? lead.budget_min)?.toString() ?? '')
  const [requirement, setRequirement] = useState(lead.requirement ?? '')
  const [category, setCategory] = useState(lead.category ?? '')
  const [leadType, setLeadType] = useState<string>(lead.lead_type ?? '')
  const [city, setCity] = useState(lead.city ?? '')
  const [reference, setReference] = useState<ReferenceValue>({ name: lead.reference ?? '', phone: lead.reference_phone ?? '' })
  const [channelPartner, setChannelPartner] = useState<ChannelPartner>({
    name: lead.channel_partner ?? '',
    phone: lead.cp_phone ?? '',
    firm: lead.cp_firm ?? '',
  })
  const [notes, setNotes] = useState(lead.notes ?? '')
  const savedFollowUpAt = toIstInput(nextFollowUp?.due_at)
  const [followUpAt, setFollowUpAt] = useState(savedFollowUpAt)
  const extraFields = extraFieldEntries(lead.extra_fields)

  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [converting, setConverting] = useState(false)
  const [lostOpen, setLostOpen] = useState(false)
  const [liveScore, setLiveScore] = useState(lead.ai_score)
  const { confirm, ConfirmDialog } = useConfirm()
  const role = useRole()
  const canTransfer = role === 'admin' || role === 'super_admin' || role === 'manager'
  const [transferOpen, setTransferOpen] = useState(false)
  const isOwner = role === 'admin' || role === 'super_admin'
  const isLost = lead.stage === 'lost'
  const lostPending = lostRequests.find((r) => r.status === 'pending')
  const lostApproved = lostRequests.find((r) => r.status === 'approved')
  // Lost isn't picked here (see Mark as LOST), but a lost lead has to show it.
  const stages = isLost ? [...SELECTABLE_LEAD_STAGES, 'lost' as const] : SELECTABLE_LEAD_STAGES
  // Only re-check when the number is actually being changed.
  const phoneChanged = phone.trim() !== (lead.phone ?? '')
  const { checking: checkingPhone, match: duplicateMatch } = useDuplicatePhoneCheck(phoneChanged ? phone : '', lead.id)

  useEffect(() => {
    if (lead.ai_score !== null) return
    autoScoreLead(lead.id, (score) => setLiveScore(score))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead.id])

  // Keep a legacy source (e.g. "Broker") selectable even though it's no longer in the list.
  const sourceOptions = source && !LEAD_SOURCES.includes(source) ? [...LEAD_SOURCES, source] : LEAD_SOURCES

  async function handleSave() {
    // Only enforce on what was touched, so older leads saved before CP and
    // reference numbers existed can still be edited.
    const sourceChanged = source !== (lead.source ?? '')
    const cpTouched =
      sourceChanged ||
      channelPartner.name !== (lead.channel_partner ?? '') ||
      channelPartner.phone !== (lead.cp_phone ?? '') ||
      channelPartner.firm !== (lead.cp_firm ?? '')
    const referenceTouched =
      sourceChanged || reference.name !== (lead.reference ?? '') || reference.phone !== (lead.reference_phone ?? '')
    const detailsError =
      (source === CP_SOURCE && cpTouched ? validateChannelPartner(channelPartner) : null) ??
      (referenceTouched ? validateReference(reference, source === REFERRAL_SOURCE) : null)
    if (detailsError) {
      setError(detailsError)
      return
    }
    const followUpChanged = !!followUpAt && followUpAt !== savedFollowUpAt
    const followUpError = followUpChanged ? validateFollowUpTime(followUpAt) : null
    if (followUpError) {
      setError(followUpError)
      return
    }
    if (duplicateMatch) {
      setError(`This number already belongs to ${duplicateMatch.full_name}. Use a different number or open the existing record.`)
      return
    }
    setSaving(true)
    setSaved(false)
    setError(null)
    const supabase = createClient()
    const { error: updateErr } = await supabase
      .from('leads')
      .update({
        full_name: fullName.trim(),
        phone: phone.trim() || null,
        email: email.trim() || null,
        source: source || null,
        // Only when changed, so an old open tab can't undo someone else's move.
        ...(stage !== lead.stage ? { stage } : {}),
        budget_min: budget ? Number(budget) : null,
        budget_max: budget ? Number(budget) : null,
        requirement: requirement.trim() || null,
        category: category || null,
        lead_type: toLeadType(leadType),
        city: city.trim() || null,
        reference: reference.name.trim() || null,
        reference_phone: reference.phone.trim() || null,
        channel_partner: source === CP_SOURCE ? channelPartner.name.trim() : null,
        cp_phone: source === CP_SOURCE ? channelPartner.phone.trim() : null,
        cp_firm: source === CP_SOURCE ? channelPartner.firm.trim() || null : null,
        notes: notes.trim() || null,
      })
      .eq('id', lead.id)
    if (updateErr) {
      setSaving(false)
      setError(updateErr.message)
      toast.error(updateErr.message)
      return
    }
    let followUpErr: string | null = null
    if (followUpChanged) {
      followUpErr = await saveLeadFollowUp({
        leadId: lead.id,
        dueAt: followUpAt,
        notes,
      })
    }
    setSaving(false)
    if (followUpErr) {
      setError(`Lead saved, but the follow-up couldn't be set: ${followUpErr}`)
      toast.error(`Follow-up not set: ${followUpErr}`)
      router.refresh()
      return
    }
    setSaved(true)
    toast.success(
      !followUpChanged
        ? 'Lead updated'
        : istDayDiff(fromIstInput(followUpAt)) > 0
          ? 'Lead updated and moved to Upcoming follow-ups'
          : 'Lead updated and follow-up set for today',
    )
    router.refresh()
    setTimeout(() => setSaved(false), 2000)
  }

  async function handleConvert() {
    const ok = await confirm({
      title: 'Convert to member?',
      description: `Convert ${lead.full_name} to a member? They'll move out of the leads pipeline.`,
      confirmLabel: 'Convert',
    })
    if (!ok) return
    setConverting(true)
    const supabase = createClient()
    const { error: convertErr } = await supabase.rpc('fn_convert_lead_to_customer', { p_lead_id: lead.id })
    setConverting(false)
    if (convertErr) {
      setError(convertErr.message)
      toast.error(convertErr.message)
      return
    }
    toast.success(`${lead.full_name} converted to member`)
    router.push('/customers')
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/leads" className="mb-3 flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-3.5" />
          All leads
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PageHeader
            crumbs={[{ label: 'Sales' }, { label: 'Pipeline', href: '/leads' }, { label: lead.full_name }]}
            title={lead.full_name}
          />
          <div className="flex items-center gap-2">
            {lead.owner?.full_name && <Badge variant="outline">Owner: {lead.owner.full_name}</Badge>}
            {canTransfer && (
              <Button variant="outline" size="sm" onClick={() => setTransferOpen(true)}>
                <ArrowLeftRight data-icon="inline-start" />
                Transfer
              </Button>
            )}
            {isLost && <Badge variant="outline" className="border-0 bg-destructive/10 text-destructive">Lost</Badge>}
            <LeadTypeBadge type={lead.lead_type} />
            {liveScore !== null && <Badge className="bg-primary/15 text-primary">AI Score {liveScore}</Badge>}
          </div>
        </div>
      </div>

      {(lostPending || isLost) && (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-[13px] text-foreground">
          {isLost ? (
            'This lead is in Lost.'
          ) : (
            <>
              {lostPending?.requester?.full_name ?? 'A team member'} asked to mark this lead as lost. It stays active until the owner decides.
              {isOwner && (
                <>
                  {' '}
                  <Link href="/approvals" className="font-medium underline">
                    Review in Approvals
                  </Link>
                </>
              )}
            </>
          )}
          {(isLost ? lostApproved?.reason : lostPending?.reason) && (
            <span className="block text-muted-foreground">Reason: {isLost ? lostApproved?.reason : lostPending?.reason}</span>
          )}
        </div>
      )}

      <Card className="rounded-2xl border-border shadow-sm">
        <CardContent className="flex flex-col gap-4 p-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-foreground">Full name</label>
              <Input value={fullName} onChange={(e) => setFullName(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-foreground">Phone</label>
              <div className="flex items-center gap-1.5">
                <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
                <Button
                  variant="outline"
                  size="icon-sm"
                  disabled={!phone}
                  aria-label={`Call ${lead.full_name}`}
                  render={<a href={phone ? `tel:${phone}` : undefined} />}
                  nativeButton={false}
                >
                  <PhoneIcon className="size-3.5" />
                </Button>
                <WhatsAppChatButton variant="outline" phone={phone} name={lead.full_name} leadId={lead.id} />
              </div>
              <DuplicatePhoneNotice checking={checkingPhone} match={duplicateMatch} />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-foreground">Email</label>
              <div className="flex items-center gap-1.5">
                <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                <Button
                  variant="outline"
                  size="icon-sm"
                  disabled={!email}
                  aria-label={`Email ${lead.full_name}`}
                  render={<a href={email ? `mailto:${email}` : undefined} />}
                  nativeButton={false}
                >
                  <Mail className="size-3.5" />
                </Button>
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-foreground">Area</label>
              <Input value={city} onChange={(e) => setCity(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-foreground">Source</label>
              <select
                value={source}
                onChange={(e) => setSource(e.target.value)}
                className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none dark:bg-input/30"
              >
                <option value="">Select…</option>
                {sourceOptions.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-foreground">Stage</label>
              <select
                value={stage}
                onChange={(e) => setStage(e.target.value as typeof stage)}
                disabled={isLost && !isOwner}
                title={isLost && !isOwner ? 'Only the owner can reopen a lost lead' : undefined}
                className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm capitalize outline-none dark:bg-input/30"
              >
                {stages.map((s) => (
                  <option key={s} value={s}>
                    {LEAD_STAGE_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>
            <LeadTypeSelect id="lead_type_edit" value={leadType} onChange={setLeadType} />
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-foreground">Budget (₹)</label>
              <Input
                type="text"
                inputMode="numeric"
                value={budget}
                onChange={(e) => setBudget(sanitizeDigits(e.target.value))}
              />
            </div>
            {source === CP_SOURCE && <ChannelPartnerField value={channelPartner} onChange={setChannelPartner} />}
            <ReferenceField value={reference} onChange={setReference} required={source === REFERRAL_SOURCE} />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-foreground">Segment</label>
              <Input value={requirement} onChange={(e) => setRequirement(e.target.value)} placeholder="e.g. 2 BHK, 3 BHK, Villa, Office" />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="lead_category" className="text-sm font-medium text-foreground">Category</label>
              <select
                id="lead_category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
              >
                <option value="">Select…</option>
                {LEAD_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
          </div>


          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-foreground">Remarks</label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>

          <div className="flex flex-col gap-1.5 sm:max-w-xs">
            <label htmlFor="lead_follow_up_at" className="text-sm font-medium text-foreground">
              Follow-up date &amp; time
            </label>
            <Input
              id="lead_follow_up_at"
              type="datetime-local"
              value={followUpAt}
              disabled={isLost}
              onChange={(e) => setFollowUpAt(e.target.value)}
            />
            <p className="text-[12px] text-muted-foreground">
              {nextFollowUp ? 'Changing this moves the open follow-up.' : 'Saving adds a call follow-up for this lead.'}{' '}
              <Link href="/follow-ups" className="underline hover:text-foreground">
                Follow-ups
              </Link>
            </p>
          </div>

          {extraFields.length > 0 && (
            <div className="flex flex-col gap-2 rounded-xl border border-border p-3">
              <p className="text-sm font-medium text-foreground">Imported details</p>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
                {extraFields.map(([label, value]) => (
                  <div key={label} className="flex min-w-0 flex-col">
                    <dt className="text-[12px] text-muted-foreground">{label}</dt>
                    <dd className="whitespace-pre-wrap break-words text-sm text-foreground">{value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}

          {error && <p className="text-[13px] text-destructive">{error}</p>}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button disabled={saving || checkingPhone || !!duplicateMatch} onClick={handleSave}>
              {saving ? <Loader2 className="animate-spin" /> : saved ? <Check data-icon="inline-start" /> : null}
              {saved ? 'Saved' : 'Save changes'}
            </Button>
            <div className="flex items-center gap-2">
              {!isLost && (
                <Button variant="outline" disabled={converting} onClick={handleConvert}>
                  {converting ? <Loader2 className="animate-spin" /> : <Repeat data-icon="inline-start" />}
                  Convert to Member
                </Button>
              )}
              {!isLost && !lead.converted_customer_id && (
                <Button variant="destructive" disabled={!!lostPending && !isOwner} onClick={() => setLostOpen(true)}>
                  <XCircle data-icon="inline-start" />
                  {lostPending && !isOwner ? 'Waiting for owner' : 'Mark as LOST'}
                </Button>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
      <ConfirmDialog />
      <FollowUpHistory items={history} />
      <MarkLostDialog
        lead={lostOpen ? lead : null}
        onOpenChange={setLostOpen}
        onMarked={(result) => result === 'lost' && setStage('lost')}
      />
      <TransferLeadDialog open={transferOpen} onOpenChange={setTransferOpen} lead={lead} />
    </div>
  )
}
