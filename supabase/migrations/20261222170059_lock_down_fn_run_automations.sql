-- fn_run_automations is SECURITY DEFINER and does not check who calls it, but
-- it was exposed at /rest/v1/rpc/fn_run_automations to everyone, signed in or
-- not. Anyone knowing an organisation's id could run its automations with a
-- made-up record (notifications, tasks, queued WhatsApp messages).
--
-- Only the fn_trg_*_automation triggers need it. They are SECURITY DEFINER and
-- owned by the same role as this function, so they keep working.
revoke execute on function public.fn_run_automations(text, uuid, jsonb, text) from public, anon, authenticated;
