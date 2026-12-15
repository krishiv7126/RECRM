'use client'

import type { ImportResult } from '@/components/import/import-result-banner'
import { createClient } from '@/lib/supabase/client'
import type { Database } from '@/lib/supabase/types'
import { currentMember, existingPhoneKeys, insertWithRowErrors } from '@/lib/import/context'
import { findHeaderRow, phoneKey, pick, readSpreadsheet, toRecords } from '@/lib/import/spreadsheet'
import { phoneColumnNotes, prepareEmailColumn, preparePhoneColumn } from '@/lib/import/phone-column'

const NAME_COLUMNS = ['name', 'full name', 'member', 'member name', 'customer', 'customer name', 'client name', 'client']
const PHONE_COLUMNS = ['phone', 'mobile', 'phone number', 'phone no', 'mobile no', 'mobile number', 'contact', 'contact no', 'contact number', 'whatsapp']

/** Reads a CSV/Excel file of members and inserts the new ones. */
export async function importMembers(file: File): Promise<ImportResult> {
  const grid = await readSpreadsheet(file)
  // Finds the phone column whatever it's called ("Phone 1 - Value", "Mobile Phone"...) and renames it "Phone".
  const headerIndex = findHeaderRow(grid, NAME_COLUMNS)
  if (headerIndex >= 0) prepareEmailColumn(grid, headerIndex)
  const phoneInfo = headerIndex >= 0 ? preparePhoneColumn(grid, headerIndex) : null
  const table = toRecords(grid, NAME_COLUMNS)
  if (!table) {
    throw new Error('Couldn\'t find a name column. Add a column called "Name" (or "Member Name", "Customer Name").')
  }
  if (table.records.length === 0) throw new Error('The file has headers but no rows.')

  const phoneOf = (r: Record<string, string>) => pick(r, ...PHONE_COLUMNS)
  const supabase = createClient()
  const me = await currentMember(supabase)
  // Org-wide, members only: a number that belongs to a lead may still become a member.
  const seen = await existingPhoneKeys(
    supabase,
    table.records.map(({ data }) => phoneOf(data)),
    'customers',
  )

  const details: string[] = []
  let duplicates = 0
  const rows: { row: number; label: string; data: Database['public']['Tables']['customers']['Insert'] }[] = []
  table.records.forEach(({ row: rowNumber, data: r }) => {
    const fullName = pick(r, ...NAME_COLUMNS)
    if (!fullName) {
      details.push(`Row ${rowNumber}: name is empty`)
      return
    }
    const phone = phoneOf(r)
    const k = phoneKey(phone)
    if (k.length === 10 && seen.has(k)) {
      duplicates++
      details.push(`Row ${rowNumber} · ${fullName}: skipped, ${phone} is already a member`)
      return
    }
    if (k.length === 10) seen.add(k)
    rows.push({
      row: rowNumber,
      label: fullName,
      data: {
        org_id: me.orgId,
        owner_id: me.id,
        full_name: fullName,
        phone: phone || null,
        email: pick(r, 'email', 'e mail', 'email id', 'email address') || null,
        city: pick(r, 'area', 'city', 'location', 'locality') || null,
        address: pick(r, 'address') || null,
        reference: pick(r, 'reference', 'referred by', 'reference name') || null,
        reference_phone: pick(r, 'reference number', 'reference phone', 'reference no', 'referrer phone') || null,
        notes: pick(r, 'remarks', 'notes', 'remark', 'comments') || null,
      },
    })
  })

  const { inserted, errors } = await insertWithRowErrors((batch) => supabase.from('customers').insert(batch), rows)
  const skipped = table.records.length - inserted
  const phoneNotes = phoneInfo ? phoneColumnNotes(phoneInfo, table.records.length, 'members') : []
  return {
    tone: inserted === 0 ? 'error' : skipped > 0 || phoneNotes.length > 0 ? 'warning' : 'success',
    title: `Imported ${inserted} member${inserted === 1 ? '' : 's'} of ${table.records.length}${duplicates ? ` · ${duplicates} already in the CRM` : ''}.`,
    details: [...phoneNotes, ...errors, ...details],
  }
}
