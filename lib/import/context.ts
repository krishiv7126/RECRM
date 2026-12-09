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

/** Every phone key in a table the user can see. Pages past PostgREST's 1,000-row cap. */
export async function existingPhoneKeys(supabase: Client, table: 'customers' | 'leads') {
  const keys = new Set<string>()
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select('phone').not('phone', 'is', null).range(from, from + 999)
    if (error) throw new Error(error.message)
    for (const r of data ?? []) {
      const k = phoneKey(r.phone)
      if (k.length === 10) keys.add(k)
    }
    if (!data || data.length < 1000) break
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
