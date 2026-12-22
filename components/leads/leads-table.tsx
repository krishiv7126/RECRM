'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Filter,
  Loader2,
  Mail,
  MoreHorizontal,
  Phone,
  Plus,
  Search,
  Upload,
} from 'lucide-react'
import { toast } from 'sonner'
import { WhatsAppChatButton } from '@/components/whatsapp/whatsapp-chat-button'
import { CP_SOURCE, REFERRAL_SOURCE } from '@/lib/leads/cp-source'
import { deriveTemperature, TEMPERATURE_COLORS } from '@/lib/leads/temperature'
import { formatDueLabel, istDayDiff } from '@/lib/ist'
import { PageHeader } from '@/components/dashboard/page-header'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { CreateLeadDialog } from '@/components/leads/create-lead-dialog'
import { useConfirm } from '@/components/ui/use-confirm'
import { createClient } from '@/lib/supabase/client'
import { autoScoreLead } from '@/lib/leads/auto-score'
import { cn } from '@/lib/utils'
import { sanitizeDigits } from '@/lib/sanitize-number-input'
import type { Database } from '@/lib/supabase/types'
import { LeadTypeBadge } from '@/components/leads/lead-type'
import { MarkLostDialog } from '@/components/leads/mark-lost-dialog'
import { TransferLeadDialog } from '@/components/leads/transfer-lead-dialog'
import { ImportResultBanner, type ImportResult } from '@/components/import/import-result-banner'
import { readSpreadsheet, SPREADSHEET_ACCEPT } from '@/lib/import/spreadsheet'
import { importLeadGrid, leadImportDetails, prepareLeadGrid } from '@/lib/leads/import-leads'
import { phoneColumnNotes } from '@/lib/import/phone-column'
import { ImportTemplateButton } from '@/components/import/import-template-button'
import { useRole } from '@/lib/role-context'
import { LEAD_CATEGORIES, LEAD_STAGE_LABELS, LEAD_TYPES, leadCategoryLabel } from '@/lib/leads/lead-fields'

type LeadStage = Database['public']['Enums']['lead_stage']
const REFRESH_POLL_MS = 15000

interface LeadRow {
  id: string
  full_name: string
  email: string | null
  phone: string | null
  requirement: string | null
  category: string | null
  budget_min: number | null
  budget_max: number | null
  source: string | null
  channel_partner?: string | null
  cp_firm?: string | null
  reference?: string | null
  stage: LeadStage
  ai_score: number | null
  created_at: string
  city: string | null
  tags: string[] | null
  owner_id: string | null
  owner: { full_name: string } | null
  lead_type: string | null
  converted_customer_id: string | null
  /** Earliest open follow-up. */
  next_follow_up_at?: string | null
  has_visit?: boolean
  /** Waiting for the owner to approve LOST. */
  lost_pending?: boolean
}

function formatCr(amount: number) {
  return amount >= 10000000 ? `₹${(amount / 10000000).toFixed(1)}Cr` : `₹${Math.round(amount / 100000)}L`
}

// Leads carry a single budget now. Older leads may still have a min/max
// range saved, so fall back to whichever end exists (max first).
function formatBudget(min: number | null, max: number | null) {
  const budget = max ?? min
  return budget ? formatCr(budget) : '—'
}

function getInitials(name: string) {
  return name.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase()
}

const stageLabels = LEAD_STAGE_LABELS

const stageStyles: Record<LeadStage, string> = {
  new: 'bg-muted text-muted-foreground',
  contacted: 'bg-accent text-accent-foreground',
  qualified: 'bg-secondary text-secondary-foreground',
  proposal: 'bg-primary/15 text-primary',
  site_visit: 'border border-primary/40 bg-transparent text-primary',
  re_visit: 'border border-primary/60 bg-primary/5 text-primary',
  won: 'bg-success/15 text-success',
  lost: 'bg-destructive/10 text-destructive',
  archive: 'bg-muted text-muted-foreground',
}

type FilterTab = 'all' | 'hot' | 'warm' | 'cold' | 'new' | 'pending' | 'won' | 'lost'

function isUpcoming(lead: LeadRow) {
  return !!lead.next_follow_up_at && istDayDiff(lead.next_follow_up_at) > 0
}

/** Needs action: a follow-up due today or earlier, or a scheduled site visit. */
function isPending(lead: LeadRow) {
  return lead.stage !== 'lost' && !isUpcoming(lead) && (!!lead.next_follow_up_at || !!lead.has_visit)
}

export function LeadsTable({ initialLeads }: { initialLeads: LeadRow[] }) {
  const router = useRouter()
  const [leads, setLeads] = useState(initialLeads)
  const [activeTab, setActiveTab] = useState<FilterTab>('all')
  const role = useRole()
  const canTransfer = role === 'admin' || role === 'super_admin' || role === 'manager'
  const [transferLead, setTransferLead] = useState<LeadRow | null>(null)
  const isOwner = role === 'admin' || role === 'super_admin'
  const [lostLead, setLostLead] = useState<LeadRow | null>(null)
  const [query, setQuery] = useState('')
  const [showFilters, setShowFilters] = useState(false)
  const [sourceFilter, setSourceFilter] = useState('')
  const [stageFilter, setStageFilter] = useState('')
  const [budgetMinFilter, setBudgetMinFilter] = useState('')
  const [cityFilter, setCityFilter] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [importing, setImporting] = useState<string | null>(null)
  const [importResult, setImportResult] = useState<ImportResult | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const { confirm, ConfirmDialog } = useConfirm()

  useEffect(() => {
    setLeads(initialLeads)
  }, [initialLeads])

  // New/updated leads should appear without a manual reload. Postgres
  // Changes + RLS is best-effort (see approvals-list.tsx), so a 15s poll
  // backs it up.
  useEffect(() => {
    let cancelled = false
    const supabase = createClient()
    const channel = supabase.channel('leads-live')

    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'leads' },
      () => {
        if (cancelled) return
        router.refresh()
      },
    )
    channel.subscribe()

    const poll = setInterval(() => {
      if (!cancelled) router.refresh()
    }, REFRESH_POLL_MS)

    return () => {
      cancelled = true
      clearInterval(poll)
      supabase.removeChannel(channel)
    }
  }, [router])

  const sources = useMemo(() => Array.from(new Set(leads.map((l) => l.source).filter(Boolean))) as string[], [leads])
  const cities = useMemo(() => Array.from(new Set(leads.map((l) => l.city).filter(Boolean))) as string[], [leads])

  // Leads should show an AI score without anyone clicking "Score" — pick up
  // any unscored leads in the background, a few at a time, and patch the
  // score into local state as each one comes back.
  const scoreAttempted = useRef<Set<string>>(new Set())
  useEffect(() => {
    const unscored = leads.filter((l) => l.ai_score === null && !scoreAttempted.current.has(l.id)).slice(0, 10)
    if (unscored.length === 0) return
    unscored.forEach((l) => scoreAttempted.current.add(l.id))

    let cancelled = false
    ;(async () => {
      for (const lead of unscored) {
        if (cancelled) return
        await autoScoreLead(lead.id, (score) => {
          setLeads((prev) => prev.map((l) => (l.id === lead.id ? { ...l, ai_score: score } : l)))
        })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [leads])

  // Leads with a future follow-up live under Follow-ups → Upcoming until that
  // day comes, and lost ones under the Lost tab. A search looks at everything.
  const inList = useMemo(() => leads.filter((l) => l.stage !== 'lost' && !isUpcoming(l)), [leads])
  const upcomingCount = useMemo(() => leads.filter((l) => l.stage !== 'lost' && isUpcoming(l)).length, [leads])
  const searching = query.trim().length > 0

  const counts = useMemo(
    () => ({
      all: inList.length,
      hot: inList.filter((l) => l.lead_type === 'hot').length,
      warm: inList.filter((l) => l.lead_type === 'warm').length,
      cold: inList.filter((l) => l.lead_type === 'cold').length,
      new: inList.filter((l) => l.stage === 'new').length,
      pending: inList.filter(isPending).length,
      won: leads.filter((l) => l.stage === 'won').length,
      lost: leads.filter((l) => l.stage === 'lost').length,
    }),
    [leads, inList],
  )

  const newToday = useMemo(() => leads.filter((l) => istDayDiff(l.created_at) === 0).length, [leads])

  const filteredLeads = useMemo(() => {
    const base = searching || activeTab === 'lost' || activeTab === 'won' ? leads : inList
    return base.filter((lead) => {
      const matchesTab =
        activeTab === 'all' ||
        (activeTab === 'pending' ? isPending(lead) : lead.stage === activeTab || lead.lead_type === activeTab)

      const q = query.trim().toLowerCase()
      const matchesQuery =
        q.length === 0 ||
        lead.full_name.toLowerCase().includes(q) ||
        (lead.email ?? '').toLowerCase().includes(q) ||
        (lead.phone ?? '').toLowerCase().includes(q) ||
        (lead.requirement ?? '').toLowerCase().includes(q)

      const matchesSource = !sourceFilter || lead.source === sourceFilter
      const matchesStage = !stageFilter || lead.stage === stageFilter
      const matchesBudget = !budgetMinFilter || (lead.budget_max ?? lead.budget_min ?? 0) >= Number(budgetMinFilter)
      const matchesCity = !cityFilter || lead.city === cityFilter
      const matchesCategory = !categoryFilter || lead.category === categoryFilter
      const matchesType = !typeFilter || (lead.lead_type ?? 'none') === typeFilter

      return matchesTab && matchesQuery && matchesSource && matchesStage && matchesBudget && matchesCity && matchesCategory && matchesType
    })
  }, [leads, inList, searching, activeTab, query, sourceFilter, stageFilter, budgetMinFilter, cityFilter, categoryFilter, typeFilter])

  const tabs: { key: FilterTab; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: counts.all },
    { key: 'hot', label: 'Hot 🔥', count: counts.hot },
    { key: 'warm', label: 'Warm', count: counts.warm },
    { key: 'cold', label: 'Cold', count: counts.cold },
    { key: 'new', label: 'New', count: counts.new },
    { key: 'pending', label: 'Pending', count: counts.pending },
    { key: 'won', label: 'Booked', count: counts.won },
    { key: 'lost', label: 'Lost', count: counts.lost },
  ]

  const activeFilterCount = [sourceFilter, stageFilter, budgetMinFilter, cityFilter, categoryFilter, typeFilter].filter(Boolean).length

  function clearFilters() {
    setSourceFilter('')
    setStageFilter('')
    setBudgetMinFilter('')
    setCityFilter('')
    setCategoryFilter('')
    setTypeFilter('')
  }

  async function handleConvert(lead: LeadRow) {
    const ok = await confirm({
      title: 'Convert to member?',
      description: `Convert ${lead.full_name} to a member? They'll move out of the leads pipeline.`,
      confirmLabel: 'Convert',
    })
    if (!ok) return
    const supabase = createClient()
    const { error } = await supabase.rpc('fn_convert_lead_to_customer', { p_lead_id: lead.id })
    if (error) {
      toast.error(error.message)
      return
    }
    toast.success(`${lead.full_name} converted to member`)
    router.refresh()
  }

  // Accepts CSV/TSV or Excel (.xlsx). The file is read in the browser, checked
  // with a dry run, confirmed by the user, then imported in chunks.
  async function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setImportResult(null)
    setImporting('Reading file…')

    try {
      const grid = await readSpreadsheet(file)
      if (grid.length === 0) throw new Error('The file has no rows.')

      // Finds the phone column whatever it's called (contact exports use
      // "Phone 1 - Value", "Mobile Phone"...) before the function sees the file.
      const prepared = prepareLeadGrid(grid)

      setImporting('Checking rows…')
      const check = await importLeadGrid(grid, { dryRun: true })
      setImporting(null)
      const phoneNotes = prepared ? phoneColumnNotes(prepared.phone, check.totalRows, 'leads') : []
      if (check.imported === 0) {
        setImportResult({ tone: 'error', title: 'Nothing to import from this file.', details: [...phoneNotes, ...leadImportDetails(check)] })
        return
      }

      const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
      const noPhones = !!prepared && (!prepared.phone.header || prepared.phone.missingRows.length + prepared.phone.exponentRows.length >= check.totalRows)
      const notes = [
        ...phoneNotes,
        prepared?.phone.header && !noPhones && `Phone numbers are read from the “${prepared.phone.header}” column.`,
        check.skippedDuplicates > 0 && `${plural(check.skippedDuplicates, 'row')} will be skipped as duplicate numbers (already in the CRM or repeated in the file).`,
        check.failed > 0 && `${plural(check.failed, 'row')} can't be imported (shown after import).`,
        check.extraColumns.length > 0 && `These columns are saved on each lead under Imported details: ${check.extraColumns.join(', ')}.`,
      ].filter(Boolean)
      const ok = await confirm({
        title: noPhones ? `Import ${plural(check.imported, 'lead')} without phone numbers?` : `Import ${plural(check.imported, 'lead')}?`,
        description: [`From ${file.name}. New leads are auto-assigned and run your “lead created” automations.`, ...notes].join(' '),
        confirmLabel: noPhones ? 'Import without numbers' : 'Import',
        destructive: noPhones,
      })
      if (!ok) return

      setImporting('Importing…')
      const result = await importLeadGrid(grid, {
        onProgress: (done, total) => total > 250 && setImporting(`Importing ${Math.min(done, total)}/${total}…`),
      })
      const problems = result.failed + result.skippedDuplicates + phoneNotes.length
      setImportResult({
        tone: result.imported === 0 ? 'error' : problems > 0 ? 'warning' : 'success',
        title: `Imported ${plural(result.imported, 'lead')} of ${result.totalRows}.`,
        details: [...phoneNotes, ...leadImportDetails(result)],
      })
      router.refresh()
    } catch (err) {
      setImportResult({ tone: 'error', title: (err as Error).message || 'Import failed.' })
    } finally {
      setImporting(null)
    }
  }

  return (
    <>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <PageHeader
          crumbs={[{ label: 'Sales' }, { label: 'Pipeline' }, { label: 'Leads' }]}
          title="Leads"
          description={`${counts.all} active · ${newToday} new today · ${counts.hot} hot leads waiting`}
        />
        <div className="flex shrink-0 items-center gap-2">
          <ImportTemplateButton template="leads" />
          <input ref={fileInputRef} type="file" accept={SPREADSHEET_ACCEPT} className="hidden" onChange={handleImportFile} />
          <Button
            variant="outline"
            size="sm"
            disabled={!!importing}
            title="Import leads from a CSV or Excel (.xlsx) file"
            onClick={() => fileInputRef.current?.click()}
          >
            {importing ? <Loader2 className="animate-spin" /> : <Upload data-icon="inline-start" />}
            {importing ?? 'Import'}
          </Button>
          <CreateLeadDialog
            trigger={
              <Button size="sm" className="bg-foreground text-background hover:bg-foreground/85">
                <Plus data-icon="inline-start" />
                New Lead
              </Button>
            }
          />
        </div>
      </div>

      {importResult && <ImportResultBanner result={importResult} onDismiss={() => setImportResult(null)} />}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={cn(
                'flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-medium transition-colors',
                activeTab === tab.key
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-card text-muted-foreground ring-1 ring-border hover:text-foreground',
              )}
            >
              {tab.label}
              <span
                className={cn(
                  'flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-semibold',
                  activeTab === tab.key ? 'bg-primary-foreground/20' : 'bg-muted text-muted-foreground',
                )}
              >
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        <div className="relative flex items-center gap-2">
          <InputGroup className="w-56">
            <InputGroupAddon>
              <Search className="size-4" />
            </InputGroupAddon>
            <InputGroupInput placeholder="Search leads…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </InputGroup>
          <Button variant="outline" size="sm" onClick={() => setShowFilters((v) => !v)}>
            <Filter data-icon="inline-start" />
            Filter
            {activeFilterCount > 0 && (
              <span className="flex size-4 items-center justify-center rounded-full bg-primary text-[10px] text-primary-foreground">
                {activeFilterCount}
              </span>
            )}
          </Button>

          {showFilters && (
            <div className="absolute top-full right-0 z-30 mt-1.5 w-72 rounded-xl border border-border bg-card p-4 shadow-lg">
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[12px] font-medium text-foreground/80">Source</label>
                  <select
                    value={sourceFilter}
                    onChange={(e) => setSourceFilter(e.target.value)}
                    className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-[13px] outline-none dark:bg-input/30"
                  >
                    <option value="">All</option>
                    {sources.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-[12px] font-medium text-foreground/80">Stage</label>
                  <select
                    value={stageFilter}
                    onChange={(e) => setStageFilter(e.target.value)}
                    className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-[13px] outline-none dark:bg-input/30"
                  >
                    <option value="">All</option>
                    {Object.entries(stageLabels).filter(([key]) => key !== 'archive' && key !== 'lost').map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-[12px] font-medium text-foreground/80">Budget at least (₹)</label>
                  <Input
                    type="text"
                    inputMode="numeric"
                    value={budgetMinFilter}
                    onChange={(e) => setBudgetMinFilter(sanitizeDigits(e.target.value))}
                    placeholder="e.g. 5000000"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-[12px] font-medium text-foreground/80">Area</label>
                  <select
                    value={cityFilter}
                    onChange={(e) => setCityFilter(e.target.value)}
                    className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-[13px] outline-none dark:bg-input/30"
                  >
                    <option value="">All</option>
                    {cities.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-[12px] font-medium text-foreground/80">Category</label>
                  <select
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-[13px] outline-none dark:bg-input/30"
                  >
                    <option value="">All</option>
                    {LEAD_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="lead_type_filter" className="text-[12px] font-medium text-foreground/80">Lead type</label>
                  <select
                    id="lead_type_filter"
                    value={typeFilter}
                    onChange={(e) => setTypeFilter(e.target.value)}
                    className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-[13px] outline-none dark:bg-input/30"
                  >
                    <option value="">All</option>
                    {LEAD_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                    <option value="none">No type</option>
                  </select>
                </div>
                <div className="flex justify-between">
                  <Button variant="ghost" size="sm" onClick={clearFilters}>
                    Clear
                  </Button>
                  <Button size="sm" onClick={() => setShowFilters(false)}>
                    Apply
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {upcomingCount > 0 && !searching && activeTab !== 'lost' && (
        <p className="-mt-3 text-[13px] text-muted-foreground">
          {upcomingCount} lead{upcomingCount === 1 ? ' has' : 's have'} a future follow-up and {upcomingCount === 1 ? 'is' : 'are'} in{' '}
          <Link href="/follow-ups?tab=upcoming" className="font-medium text-primary hover:underline">
            Upcoming follow-ups
          </Link>
          .
        </p>
      )}

      <div className="overflow-hidden rounded-2xl bg-card ring-1 ring-border">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1100px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-border text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-3">Lead</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Segment</th>
                <th className="px-4 py-3">Budget</th>
                <th className="px-4 py-3">Source</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Score</th>
                <th className="px-4 py-3">Owner</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredLeads.map((lead) => {
                const temp = deriveTemperature(lead.ai_score)
                return (
                <tr key={lead.id} className="border-b border-border/70 transition-colors last:border-b-0 hover:bg-accent/50">
                  <td className="px-4 py-3">
                    <Link href={`/leads/${lead.id}`} className="flex items-center gap-2.5">
                      <Avatar size="sm">
                        <AvatarFallback>{getInitials(lead.full_name)}</AvatarFallback>
                      </Avatar>
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate font-medium text-foreground hover:underline">{lead.full_name}</span>
                        <span className="truncate text-[12px] text-muted-foreground">
                          {lead.email ?? '—'}
                          {lead.city ? ` · ${lead.city}` : ''}
                        </span>
                      </div>
                    </Link>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <LeadTypeBadge type={lead.lead_type} />
                  </td>
                  <td className="max-w-[220px] px-4 py-3 text-foreground/80">
                    <span className="line-clamp-2">{lead.requirement ?? '—'}</span>
                    {leadCategoryLabel(lead.category) && (
                      <span className="block text-[11px] text-muted-foreground">{leadCategoryLabel(lead.category)}</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 font-medium text-foreground">
                    {formatBudget(lead.budget_min, lead.budget_max)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-foreground/80">
                    {lead.source ?? '—'}
                    {(() => {
                      const via =
                        lead.source === CP_SOURCE
                          ? [lead.channel_partner, lead.cp_firm].filter(Boolean).join(' · ')
                          : lead.source === REFERRAL_SOURCE
                            ? lead.reference
                            : null
                      return via ? <span className="block text-[11px] text-muted-foreground">{via}</span> : null
                    })()}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <Badge className={cn('rounded-full', stageStyles[lead.stage])} variant="outline">
                      {stageLabels[lead.stage]}
                    </Badge>
                    {lead.lost_pending && (
                      <span className="mt-1 block text-[11px] font-medium text-destructive">Lost · waiting for owner</span>
                    )}
                    {lead.stage !== 'lost' && lead.next_follow_up_at && (
                      <span className="mt-1 block text-[11px] text-muted-foreground">
                        Follow-up {formatDueLabel(lead.next_follow_up_at)}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <div className="flex w-16 flex-col gap-1">
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{ width: `${lead.ai_score ?? 0}%`, ...(temp ? { backgroundColor: TEMPERATURE_COLORS[temp] } : {}) }}
                          />
                        </div>
                        <span className="text-[11px] font-semibold text-foreground">{lead.ai_score ?? '—'}</span>
                      </div>
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-foreground/80">{lead.owner?.full_name ?? '—'}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={!lead.phone}
                        aria-label={`Call ${lead.full_name}`}
                        render={<a href={lead.phone ? `tel:${lead.phone}` : undefined} />}
                        nativeButton={false}
                      >
                        <Phone className="size-3.5" />
                      </Button>
                      <WhatsAppChatButton variant="ghost" phone={lead.phone} name={lead.full_name} leadId={lead.id} />
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={!lead.email}
                        aria-label={`Email ${lead.full_name}`}
                        render={<a href={lead.email ? `mailto:${lead.email}` : undefined} />}
                        nativeButton={false}
                      >
                        <Mail className="size-3.5" />
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button variant="ghost" size="icon-sm" aria-label={`More actions for ${lead.full_name}`}>
                              <MoreHorizontal className="size-3.5" />
                            </Button>
                          }
                        />
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem render={<Link href={`/leads/${lead.id}`} />}>View profile</DropdownMenuItem>
                          <DropdownMenuItem render={<Link href={`/leads/${lead.id}`} />}>Edit lead</DropdownMenuItem>
                          {lead.stage !== 'lost' && (
                            <DropdownMenuItem onClick={() => handleConvert(lead)}>Convert to member</DropdownMenuItem>
                          )}
                          {canTransfer && <DropdownMenuItem onClick={() => setTransferLead(lead)}>Transfer lead</DropdownMenuItem>}
                          {lead.stage !== 'lost' && !lead.converted_customer_id && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                variant="destructive"
                                disabled={lead.lost_pending && !isOwner}
                                onClick={() => setLostLead(lead)}
                              >
                                {lead.lost_pending && !isOwner ? 'Waiting for owner' : 'Mark as LOST'}
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </td>
                </tr>
              )})}
              {filteredLeads.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center text-muted-foreground">
                    No leads match your filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <ConfirmDialog />
      <MarkLostDialog
        lead={lostLead}
        onOpenChange={(o) => !o && setLostLead(null)}
        onMarked={(result) =>
          setLeads((prev) =>
            prev.map((l) =>
              l.id !== lostLead?.id ? l : result === 'lost' ? { ...l, stage: 'lost', lost_pending: false } : { ...l, lost_pending: true },
            ),
          )
        }
      />
      <TransferLeadDialog
        open={!!transferLead}
        onOpenChange={(o) => !o && setTransferLead(null)}
        lead={transferLead}
        onTransferred={(ownerId, ownerName) =>
          setLeads((prev) =>
            prev.map((l) => (l.id === transferLead?.id ? { ...l, owner_id: ownerId, owner: { full_name: ownerName } } : l)),
          )
        }
      />
    </>
  )
}
