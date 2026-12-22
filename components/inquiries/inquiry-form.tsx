'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Check, ClipboardPlus, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/dashboard/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent } from '@/components/ui/card'
import { DuplicatePhoneNotice } from '@/components/leads/duplicate-phone-notice'
import { ReferenceField, validateReference, type ReferenceValue } from '@/components/leads/reference-field'
import { LeadTypeSelect, toLeadType } from '@/components/leads/lead-type'
import { createClient } from '@/lib/supabase/client'
import { autoScoreLead } from '@/lib/leads/auto-score'
import { useDuplicatePhoneCheck } from '@/lib/leads/use-duplicate-phone-check'
import { sanitizeDigits } from '@/lib/sanitize-number-input'

const INQUIRY_SOURCE = 'Offline Inquiry'

export function InquiryForm() {
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [city, setCity] = useState('')
  const [budget, setBudget] = useState('')
  const [leadType, setLeadType] = useState('')
  const [reference, setReference] = useState<ReferenceValue>({ name: '', phone: '' })
  const [requirement, setRequirement] = useState('')
  const [notes, setNotes] = useState('')

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [justLogged, setJustLogged] = useState<string | null>(null)

  const { checking: checkingPhone, match: duplicateMatch } = useDuplicatePhoneCheck(phone)

  function resetForm() {
    setFullName('')
    setPhone('')
    setEmail('')
    setCity('')
    setBudget('')
    setLeadType('')
    setReference({ name: '', phone: '' })
    setRequirement('')
    setNotes('')
    setError(null)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!fullName.trim()) {
      setError('Full name is required.')
      return
    }
    const referenceError = validateReference(reference, false)
    if (referenceError) {
      setError(referenceError)
      return
    }
    if (checkingPhone) {
      setError('Still checking this number against existing records — try again in a moment.')
      return
    }
    if (duplicateMatch) {
      setError(
        `This number already belongs to an existing ${duplicateMatch.type === 'customer' ? 'member' : 'lead'} (${duplicateMatch.full_name}). Open the existing record instead of creating a duplicate.`,
      )
      return
    }
    setSubmitting(true)
    setError(null)

    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      setError('Not signed in.')
      setSubmitting(false)
      return
    }

    const { data: me } = await supabase.from('platform_users').select('org_id').eq('auth_user_id', user.id).single()
    if (!me?.org_id) {
      setError('Could not resolve your organization.')
      setSubmitting(false)
      return
    }

    const { data: inserted, error: insertErr } = await supabase
      .from('leads')
      .insert({
        org_id: me.org_id,
        full_name: fullName.trim(),
        phone: phone.trim() || null,
        email: email.trim() || null,
        city: city.trim() || null,
        budget_min: budget ? Number(budget) : null,
        budget_max: budget ? Number(budget) : null,
        reference: reference.name.trim() || null,
        reference_phone: reference.phone.trim() || null,
        requirement: requirement.trim() || null,
        notes: notes.trim() || null,
        source: INQUIRY_SOURCE,
        lead_type: toLeadType(leadType),
      })
      .select('id')
      .single()

    setSubmitting(false)

    if (insertErr) {
      setError(insertErr.message)
      toast.error(insertErr.message)
      return
    }

    toast.success('Lead added')
    setJustLogged(fullName.trim())
    resetForm()
    if (inserted?.id) autoScoreLead(inserted.id)
    setTimeout(() => setJustLogged(null), 4000)
  }

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-6">
      <div>
        <Link href="/inquiries" className="mb-3 flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-3.5" />
          Logged leads
        </Link>
        <PageHeader
          crumbs={[{ label: 'Front Desk' }, { label: 'New Lead' }]}
          title="New Lead"
          description="Add a walk-in or phone enquiry — it goes straight into the sales pipeline."
        />
      </div>

      {justLogged && (
        <div className="flex items-center gap-2 rounded-2xl border border-success/30 bg-success/10 px-4 py-3 text-[13px] text-success">
          <Check className="size-4 shrink-0" />
          Added {justLogged} as a lead.
        </div>
      )}

      <Card className="rounded-2xl border-border shadow-sm">
        <CardContent className="p-5">
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="inq_full_name" className="text-sm font-medium text-foreground">
                Full name <span className="text-destructive">*</span>
              </label>
              <Input id="inq_full_name" value={fullName} onChange={(e) => setFullName(e.target.value)} required autoFocus />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="inq_phone" className="text-sm font-medium text-foreground">
                  Phone
                </label>
                <Input id="inq_phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
                <DuplicatePhoneNotice checking={checkingPhone} match={duplicateMatch} />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="inq_email" className="text-sm font-medium text-foreground">
                  Email
                </label>
                <Input id="inq_email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="inq_city" className="text-sm font-medium text-foreground">
                  Area
                </label>
                <Input id="inq_city" value={city} onChange={(e) => setCity(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="inq_budget" className="text-sm font-medium text-foreground">
                  Budget (₹)
                </label>
                <Input
                  id="inq_budget"
                  type="text"
                  inputMode="numeric"
                  value={budget}
                  onChange={(e) => setBudget(sanitizeDigits(e.target.value))}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <ReferenceField value={reference} onChange={setReference} />
              <LeadTypeSelect id="inq_type" value={leadType} onChange={setLeadType} />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="inq_requirement" className="text-sm font-medium text-foreground">
                Segment / what they're asking about
              </label>
              <Textarea
                id="inq_requirement"
                value={requirement}
                onChange={(e) => setRequirement(e.target.value)}
                placeholder="e.g. 2BHK budget 60L in Andheri, wants a site visit this weekend"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="inq_notes" className="text-sm font-medium text-foreground">
                Remarks
              </label>
              <Textarea id="inq_notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Anything else worth flagging for sales" />
            </div>

            {error && (
              <p className="text-[13px] text-destructive">
                {error}
                {duplicateMatch && (
                  <>
                    {' '}
                    <Link
                      href={duplicateMatch.type === 'lead' ? `/leads/${duplicateMatch.id}` : `/customers/${duplicateMatch.id}`}
                      className="font-medium underline"
                    >
                      Open existing {duplicateMatch.type === 'customer' ? 'member' : 'lead'}
                    </Link>
                  </>
                )}
              </p>
            )}

            <Button type="submit" disabled={submitting || checkingPhone || !!duplicateMatch} className="w-fit">
              {submitting ? <Loader2 className="animate-spin" /> : <ClipboardPlus data-icon="inline-start" />}
              Add Lead
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
