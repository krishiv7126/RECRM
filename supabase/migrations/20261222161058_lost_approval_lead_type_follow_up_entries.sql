-- Leads: owner-approved LOST, Hot/Warm/Cold type.
-- Follow-ups: history entries, "one next date per lead", lost leads drop out.
--
-- Additive: no existing row is changed or removed. Safe to run while the
-- previous version of the app is live. "Owner" here means the organisation
-- owner, i.e. role admin (or super_admin).

begin;

-- ---------------------------------------------------------------------------
-- 1. Lead type
-- ---------------------------------------------------------------------------
-- leads.temperature exists but was never user-set: every row holds the column
-- default 'warm'. A new nullable column keeps "nobody has chosen yet" apart
-- from a real choice, so existing leads start as null (shown as "No type").
alter table public.leads add column if not exists lead_type public.lead_temperature;
comment on column public.leads.lead_type is 'Hot/warm/cold, chosen by the team. Null = not set yet.';

-- ---------------------------------------------------------------------------
-- 2. Lost requests
-- ---------------------------------------------------------------------------
create table public.lead_lost_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  lead_id uuid not null references public.leads(id) on delete cascade,
  requested_by uuid references public.platform_users(id) on delete set null,
  reason text,
  previous_stage public.lead_stage not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by uuid references public.platform_users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index lead_lost_requests_one_pending on public.lead_lost_requests (lead_id) where status = 'pending';
create index lead_lost_requests_org_status on public.lead_lost_requests (org_id, status, created_at desc);
create index lead_lost_requests_lead on public.lead_lost_requests (lead_id, created_at desc);

alter table public.lead_lost_requests enable row level security;
-- Visible to anyone who can see the lead (leads' own RLS applies in here).
create policy lead_lost_requests_select on public.lead_lost_requests for select to authenticated
  using (exists (select 1 from public.leads l where l.id = lead_lost_requests.lead_id));
-- No write policies: rows only change through the functions below.
revoke all on public.lead_lost_requests from anon, authenticated;
grant select on public.lead_lost_requests to authenticated;

-- The actual enforcement. Applies to every write path (app, API, functions):
-- a signed-in non-owner can neither move a lead to lost nor bring it back.
create or replace function public.fn_guard_lead_lost()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if fn_current_role() in ('manager', 'user', 'receptionist') then
    if NEW.stage = 'lost' and (TG_OP = 'INSERT' or OLD.stage is distinct from 'lost') then
      raise exception 'Only the owner can move a lead to Lost. Use "Mark as LOST" to request approval.' using errcode = '42501';
    end if;
    if TG_OP = 'UPDATE' and OLD.stage = 'lost' and NEW.stage is distinct from 'lost' then
      raise exception 'Only the owner can reopen a lost lead.' using errcode = '42501';
    end if;
  end if;
  return NEW;
end $$;

create trigger trg_guard_lead_lost before insert or update on public.leads
  for each row execute function public.fn_guard_lead_lost();

-- However the owner moves a lead to lost, an open request for it is settled
-- and the person who asked is told.
create or replace function public.fn_settle_lost_requests()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_me uuid := fn_current_platform_user_id();
  v_requester uuid;
begin
  update lead_lost_requests
     set status = 'approved', decided_by = v_me, decided_at = now()
   where lead_id = NEW.id and status = 'pending'
  returning requested_by into v_requester;

  if v_requester is not null and v_requester is distinct from v_me then
    insert into notifications (org_id, recipient_id, type, title, body, related_type, related_id)
    values (NEW.org_id, v_requester, 'system', 'Lost request approved', NEW.full_name || ' was moved to Lost.', 'leads', NEW.id);
  end if;
  return NEW;
end $$;

create trigger trg_settle_lost_requests after update on public.leads
  for each row when (NEW.stage = 'lost' and OLD.stage is distinct from NEW.stage)
  execute function public.fn_settle_lost_requests();

-- Owner: moves the lead to Lost now. Anyone else who can work the lead:
-- files a request and leaves the lead untouched. Returns 'lost' or 'pending'.
create or replace function public.mark_lead_lost(p_lead_id uuid, p_reason text default null)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_lead leads%rowtype;
  v_me uuid := fn_current_platform_user_id();
  v_is_owner boolean := coalesce(fn_current_role() in ('admin', 'super_admin'), false);
  v_reason text := nullif(trim(p_reason), '');
  v_name text;
begin
  select * into v_lead from leads where id = p_lead_id for update;
  if not found or v_me is null or fn_is_in_scope(v_lead.owner_id, v_lead.org_id) is not true then
    raise exception 'Lead not found or not in your scope' using errcode = '42501';
  end if;
  if v_lead.stage = 'lost' then raise exception 'This lead is already in Lost'; end if;
  if v_lead.converted_customer_id is not null then
    raise exception 'This lead is already a member and cannot be marked as lost';
  end if;

  if v_is_owner then
    update leads set stage = 'lost' where id = p_lead_id;
    insert into lead_lost_requests (org_id, lead_id, requested_by, reason, previous_stage, status, decided_by, decided_at)
    values (v_lead.org_id, v_lead.id, v_me, v_reason, v_lead.stage, 'approved', v_me, now());
    return 'lost';
  end if;

  if exists (select 1 from lead_lost_requests where lead_id = p_lead_id and status = 'pending') then
    raise exception 'This lead is already waiting for the owner''s approval';
  end if;

  insert into lead_lost_requests (org_id, lead_id, requested_by, reason, previous_stage)
  values (v_lead.org_id, v_lead.id, v_me, v_reason, v_lead.stage);

  select full_name into v_name from platform_users where id = v_me;
  insert into notifications (org_id, recipient_id, type, title, body, related_type, related_id)
  select v_lead.org_id, pu.id, 'approval_pending', 'Lost lead needs approval',
         coalesce(v_name, 'A team member') || ' marked ' || v_lead.full_name || ' as lost' || coalesce(': ' || v_reason, ''),
         'leads', v_lead.id
    from platform_users pu
   where pu.org_id = v_lead.org_id and pu.role = 'admin' and pu.is_active
     and coalesce(pu.notification_preferences ->> 'approval_pending', 'true') <> 'false';
  return 'pending';
end $$;

create or replace function public.decide_lead_lost_request(p_request_id uuid, p_decision text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_req lead_lost_requests%rowtype;
  v_lead leads%rowtype;
  v_me uuid := fn_current_platform_user_id();
  v_role user_role := fn_current_role();
begin
  if p_decision is null or p_decision not in ('approved', 'rejected') then
    raise exception 'Decision must be approved or rejected';
  end if;

  select * into v_req from lead_lost_requests where id = p_request_id;
  if not found or (v_role = 'super_admin' or (v_role = 'admin' and v_req.org_id = fn_current_org_id())) is not true then
    raise exception 'Only the owner can decide this request' using errcode = '42501';
  end if;

  -- Same lock order as mark_lead_lost (lead first), then re-read the request.
  select * into v_lead from leads where id = v_req.lead_id for update;
  select * into v_req from lead_lost_requests where id = p_request_id for update;
  if v_req.status <> 'pending' then raise exception 'This request has already been %', v_req.status; end if;

  if p_decision = 'approved' then
    if v_lead.converted_customer_id is not null then
      raise exception 'This lead has become a member since the request was made. Reject the request instead.';
    end if;
    -- trg_settle_lost_requests closes the request and notifies the requester.
    update leads set stage = 'lost' where id = v_lead.id;
    return;
  end if;

  -- Rejected: the lead itself is never touched.
  update lead_lost_requests set status = 'rejected', decided_by = v_me, decided_at = now() where id = v_req.id;
  if v_req.requested_by is not null and v_req.requested_by is distinct from v_me then
    insert into notifications (org_id, recipient_id, type, title, body, related_type, related_id)
    values (v_req.org_id, v_req.requested_by, 'system', 'Lost request rejected', v_lead.full_name || ' stays active.', 'leads', v_lead.id);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Follow-up history entries
-- ---------------------------------------------------------------------------
create table public.follow_up_entries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  -- set null: deleting a follow-up must not erase what was logged against it
  follow_up_id uuid references public.follow_ups(id) on delete set null,
  lead_id uuid references public.leads(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete cascade,
  deal_id uuid references public.deals(id) on delete cascade,
  notes text not null check (trim(notes) <> ''),
  next_due_at timestamptz,
  created_by uuid references public.platform_users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index follow_up_entries_lead on public.follow_up_entries (lead_id, created_at desc);
create index follow_up_entries_follow_up on public.follow_up_entries (follow_up_id);

alter table public.follow_up_entries enable row level security;
create policy follow_up_entries_select on public.follow_up_entries for select to authenticated
  using (
    exists (select 1 from public.leads l where l.id = follow_up_entries.lead_id)
    or exists (select 1 from public.follow_ups f where f.id = follow_up_entries.follow_up_id)
  );
create policy follow_up_entries_insert on public.follow_up_entries for insert to authenticated
  with check (
    created_by = public.fn_current_platform_user_id()
    and exists (
      select 1 from public.follow_ups f
       where f.id = follow_up_entries.follow_up_id
         and f.org_id = follow_up_entries.org_id
         and f.lead_id is not distinct from follow_up_entries.lead_id
         and f.customer_id is not distinct from follow_up_entries.customer_id
         and f.deal_id is not distinct from follow_up_entries.deal_id
    )
  );
revoke all on public.follow_up_entries from anon, authenticated;
grant select, insert on public.follow_up_entries to authenticated;

-- Sets a lead's next follow-up date. An open follow-up is moved (recorded in
-- follow_up_reschedules) instead of adding a second one beside it; with a
-- future date, any other open follow-up due today or earlier moves too, so
-- the lead can't stay behind in Today/Pending. RLS applies as the caller.
create or replace function public.set_lead_next_follow_up(
  p_lead_id uuid,
  p_due_at timestamptz,
  p_notes text default null,
  p_type public.follow_up_type default 'call',
  p_owner_id uuid default null
)
returns public.follow_ups
language plpgsql
set search_path to 'public'
as $$
declare
  v_lead leads%rowtype;
  v_open follow_ups%rowtype;
  v_row follow_ups%rowtype;
  v_other uuid;
  v_owner uuid;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if p_due_at is null or p_due_at < now() - interval '1 minute' then
    raise exception 'Pick a follow-up date and time in the future';
  end if;
  select * into v_lead from leads where id = p_lead_id;
  if not found then raise exception 'Lead not found or not in your scope'; end if;
  if v_lead.stage = 'lost' then raise exception 'This lead is in Lost'; end if;

  select * into v_open from follow_ups
   where lead_id = p_lead_id and status <> 'done' order by due_at limit 1;

  if found then
    v_row := reschedule_follow_up(v_open.id, p_due_at);
    if (p_due_at at time zone 'Asia/Kolkata')::date > v_today then
      for v_other in
        select id from follow_ups
         where lead_id = p_lead_id and status <> 'done' and id <> v_open.id
           and (due_at at time zone 'Asia/Kolkata')::date <= v_today
      loop
        perform reschedule_follow_up(v_other, p_due_at);
      end loop;
    end if;
    return v_row;
  end if;

  v_owner := coalesce(p_owner_id, v_lead.owner_id, fn_current_platform_user_id());
  if fn_is_in_scope(v_owner, v_lead.org_id) is not true then v_owner := fn_current_platform_user_id(); end if;
  insert into follow_ups (org_id, owner_id, lead_id, type, due_at, notes)
  values (v_lead.org_id, v_owner, p_lead_id, p_type, p_due_at, nullif(trim(p_notes), ''))
  returning * into v_row;
  return v_row;
end $$;

-- "Take" a follow-up: store what happened, complete it, and set the next one.
-- All or nothing. Returns the next follow-up.
create or replace function public.log_follow_up(p_follow_up_id uuid, p_notes text, p_next_due_at timestamptz)
returns public.follow_ups
language plpgsql
set search_path to 'public'
as $$
declare
  v_cur follow_ups%rowtype;
  v_next follow_ups%rowtype;
begin
  if nullif(trim(p_notes), '') is null then raise exception 'Add follow-up notes'; end if;
  if p_next_due_at is null or p_next_due_at < now() - interval '1 minute' then
    raise exception 'Pick a next follow-up date and time in the future';
  end if;

  select * into v_cur from follow_ups where id = p_follow_up_id for update;
  if not found then raise exception 'Follow-up not found or not in your scope'; end if;
  if v_cur.status = 'done' then raise exception 'This follow-up is already completed'; end if;

  insert into follow_up_entries (org_id, follow_up_id, lead_id, customer_id, deal_id, notes, next_due_at, created_by)
  values (v_cur.org_id, v_cur.id, v_cur.lead_id, v_cur.customer_id, v_cur.deal_id, trim(p_notes), p_next_due_at, fn_current_platform_user_id());

  update follow_ups set status = 'done', completed_at = now() where id = v_cur.id;

  if v_cur.lead_id is not null then
    return set_lead_next_follow_up(v_cur.lead_id, p_next_due_at, p_notes, v_cur.type, v_cur.owner_id);
  end if;

  insert into follow_ups (org_id, owner_id, customer_id, deal_id, type, due_at, notes)
  values (v_cur.org_id, v_cur.owner_id, v_cur.customer_id, v_cur.deal_id, v_cur.type, p_next_due_at, trim(p_notes))
  returning * into v_next;
  return v_next;
end $$;

revoke all on function public.mark_lead_lost(uuid, text) from public, anon;
revoke all on function public.decide_lead_lost_request(uuid, text) from public, anon;
revoke all on function public.set_lead_next_follow_up(uuid, timestamptz, text, public.follow_up_type, uuid) from public, anon;
revoke all on function public.log_follow_up(uuid, text, timestamptz) from public, anon;
revoke all on function public.fn_settle_lost_requests() from public, anon, authenticated;
grant execute on function public.mark_lead_lost(uuid, text) to authenticated;
grant execute on function public.decide_lead_lost_request(uuid, text) to authenticated;
grant execute on function public.set_lead_next_follow_up(uuid, timestamptz, text, public.follow_up_type, uuid) to authenticated;
grant execute on function public.log_follow_up(uuid, text, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. No reminders for follow-ups of lost leads (otherwise unchanged)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_generate_due_reminders()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- Tasks due today or overdue, still open.
  insert into public.notifications (org_id, recipient_id, type, title, body, related_type, related_id)
  select t.org_id, t.owner_id, 'task_due', 'Task due: ' || t.title,
    case when t.due_date < current_date then 'Overdue since ' || t.due_date else 'Due today' end,
    'tasks', t.id
  from public.tasks t
  where t.due_date <= current_date
    and t.status not in ('completed', 'cancelled')
    and not exists (
      select 1 from public.notifications n
      where n.related_type = 'tasks' and n.related_id = t.id
        and n.created_at::date = current_date
    );

  -- Follow-ups past their due_at, still pending.
  insert into public.notifications (org_id, recipient_id, type, title, body, related_type, related_id)
  select f.org_id, f.owner_id, 'follow_up_due', 'Follow-up overdue',
    'A ' || f.type || ' follow-up was due ' || to_char(f.due_at, 'DD Mon HH24:MI'),
    'follow_ups', f.id
  from public.follow_ups f
  where f.due_at <= now()
    and f.status = 'pending'
    and not exists (select 1 from public.leads l where l.id = f.lead_id and l.stage = 'lost')
    and not exists (
      select 1 from public.notifications n
      where n.related_type = 'follow_ups' and n.related_id = f.id
        and n.created_at::date = current_date
    );

  -- Site visits happening in the next 2 hours, still scheduled.
  insert into public.notifications (org_id, recipient_id, type, title, body, related_type, related_id)
  select sv.org_id, sv.owner_id, 'site_visit_reminder', 'Site visit soon',
    'Scheduled at ' || to_char(sv.scheduled_at, 'DD Mon HH24:MI'),
    'site_visits', sv.id
  from public.site_visits sv
  where sv.scheduled_at between now() and now() + interval '2 hours'
    and sv.status = 'scheduled'
    and not exists (
      select 1 from public.notifications n
      where n.related_type = 'site_visits' and n.related_id = sv.id
        and n.created_at::date = current_date
    );
end;
$function$
;

commit;
