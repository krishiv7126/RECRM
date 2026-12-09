'use client'

import { createClient } from '@/lib/supabase/client'
import { phoneKey } from './spreadsheet'

type Client = ReturnType<typeof createClient>

/** The signed-in user's platform id and org, needed to stamp imported rows. */
export async function currentMember(supabase: Client) {
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error('Your session has expired. Sign in again.')
  const { data: me } = await supabase.from('platform_users').select('id, org_id').eq('auth_user_id', user.id).single()
  if (!me?.org_id) throw new Error('Could not resolve your organization.')
  return { id: me.id, orgId: me.org_id }
}

/**
 * Which of `phones` already exist anywhere in the user's organisation, as
 * last-10-digit keys. Uses fn_existing_phone_keys, which checks the whole org
 * regardless of the user's role (a plain select would only see their own
 * records) but only answers about the numbers passed in.
 * scope 'customers' checks members only; 'all' checks leads and members.
 */
export async function existingPhoneKeys(supabase: Client, phones: string[], scope: 'all' | 'customers') {
  const keys = new Set<string>()
  const wanted = Array.from(new Set(phones.map(phoneKey).filter((k) => k.length === 10)))
  for (let i = 0; i < wanted.length; i += 1000) {
    const { data, error } = await supabase.rpc('fn_existing_phone_keys', { p_phones: wanted.slice(i, i + 1000), p_scope: scope })
    if (error) throw new Error(error.message)
    for (const k of data ?? []) keys.add(k)
  }
  return keys
}

/**
 * Inserts in chunks; when a chunk is rejected, retries its rows one by one so
 * a single bad row is reported by row number instead of failing everything.
 */
export async function insertWithRowErrors<T extends object>(
  insert: (rows: T[]) => PromiseLike<{ error: { message: string } | null }>,
  rows: { row: number; label: string; data: T }[],
  chunkSize = 200,
) {
  let inserted = 0
  const errors: string[] = []
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize)
    const { error } = await insert(chunk.map((r) => r.data))
    if (!error) {
      inserted += chunk.length
      continue
    }
    for (const r of chunk) {
      const { error: rowErr } = await insert([r.data])
      if (rowErr) errors.push(`Row ${r.row} · ${r.label}: ${rowErr.message}`)
      else inserted++
    }
  }
  return { inserted, errors }
}
