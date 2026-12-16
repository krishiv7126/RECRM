'use client'

import { FunctionsHttpError } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'
import { isBlankRow, normalizeHeader } from '@/lib/import/spreadsheet'
import { prepareEmailColumn, preparePhoneColumn, type PhoneColumnInfo } from '@/lib/import/phone-column'

// Same name headers the import-leads-csv function uses to find the header row.
const FULL_NAME_HEADERS = ['full name', 'name', 'fullname', 'lead name', 'lead', 'customer name', 'client name', 'contact name',
  'customer', 'client', 'member name', 'person name', 'buyer name', 'applicant name', 'prospect name']
const FIRST_NAME_HEADERS = ['first name', 'firstname', 'given name']
const MIDDLE_NAME_HEADERS = ['middle name', 'middlename', 'additional name']
const LAST_NAME_HEADERS = ['last name', 'lastname', 'surname', 'family name']

/**
 * Fixes up a sheet before it goes to the import function: finds the lead's
 * phone column whatever it is called (see preparePhoneColumn) and, for
 * contact exports split into First/Middle/Last name, adds a full-name column
 * so the middle name isn't dropped. Edits `grid` in place.
 */
export function prepareLeadGrid(grid: string[][]): { headerIndex: number; phone: PhoneColumnInfo } | null {
  const nameHeaders = new Set([...FULL_NAME_HEADERS, ...FIRST_NAME_HEADERS])
  const headerIndex = grid.slice(0, 15).findIndex((r) => r.some((c) => nameHeaders.has(normalizeHeader(c))))
  if (headerIndex < 0) return null
  const header = grid[headerIndex]
  const names = header.map(normalizeHeader)

  const colOf = (list: string[]) => names.findIndex((h) => list.includes(h))
  const middle = colOf(MIDDLE_NAME_HEADERS)
  if (colOf(FULL_NAME_HEADERS) < 0 && middle >= 0) {
    const parts = [colOf(FIRST_NAME_HEADERS), middle, colOf(LAST_NAME_HEADERS)].filter((c) => c >= 0)
    const at = header.length
    header[at] = 'Full Name'
    for (let i = headerIndex + 1; i < grid.length; i++) {
      const row = grid[i]
      if (isBlankRow(row)) continue
      while (row.length < at) row.push('')
      row[at] = parts.map((c) => row[c] ?? '').filter(Boolean).join(' ')
    }
  }

  // Phone/email cleanup keeps only the first number or address of a cell
  // ("98… ::: 97…"). Keep the cell as written in its own column so the import
  // saves it with the lead's other details instead of dropping the rest.
  const before = grid.map((row) => [...row])
  prepareEmailColumn(grid, headerIndex)
  const phone = preparePhoneColumn(grid, headerIndex)
  const width = header.length
  for (let col = 0; col < width; col++) {
    const changed = (i: number) => (before[i][col] ?? '') !== (grid[i][col] ?? '') && !!before[i][col]
    let any = false
    for (let i = headerIndex + 1; i < grid.length; i++) if (changed(i)) any = true
    if (!any) continue
    const at = header.length
    header[at] = `${before[headerIndex][col] || header[col]} (as in file)`
    for (let i = headerIndex + 1; i < grid.length; i++) {
      const row = grid[i]
      if (isBlankRow(row)) continue
      while (row.length < at) row.push('')
      row[at] = changed(i) ? before[i][col] : ''
    }
  }
  return { headerIndex, phone }
}

export interface LeadImportSummary {
  totalRows: number
  /** Rows that were inserted (or, in a dry run, would be). */
  imported: number
  skippedDuplicates: number
  failed: number
  /** File columns with no lead field of their own, saved on each lead as extra details. */
  extraColumns: string[]
  errors: { row: number; name: string; message: string }[]
  duplicates: { row: number; name: string; phone: string }[]
}

interface FunctionResult {
  header_row: number
  total_rows: number
  inserted: number
  ready: number
  skipped_duplicates: number
  failed: number
  extra_columns?: string[]
  errors: LeadImportSummary['errors']
  duplicates: LeadImportSummary['duplicates']
}

/** Human-readable lines for the result banner: failures first, then duplicates. */
export function leadImportDetails(s: LeadImportSummary): string[] {
  const lines = s.errors.map((e) => `Row ${e.row}${e.name ? ` · ${e.name}` : ''}: ${e.message}`)
  lines.push(...s.duplicates.map((d) => `Row ${d.row} · ${d.name}: skipped, ${d.phone} is already in the CRM or earlier in the file`))
  if (s.extraColumns.length > 0) lines.push(`Also saved on each lead (under Imported details): ${s.extraColumns.join(', ')}`)
  return lines
}

/**
 * The function inserts row by row so auto-assignment stays balanced; chunks
 * keep each call well inside the edge function's time limit. A dry run
 * inserts nothing, so it sends the whole file at once (the function accepts
 * up to 5,000 rows then) and its duplicate count covers every row.
 */
const CHUNK_ROWS = 250
const DRY_RUN_CHUNK_ROWS = 5000

async function invoke(body: Record<string, unknown>): Promise<FunctionResult> {
  const { data, error } = await createClient().functions.invoke('import-leads-csv', { body })
  if (error) {
    // A non-2xx response lands here with the server's message in the body.
    let message = error.message
    if (error instanceof FunctionsHttpError) {
      try {
        const payload = await error.context.json()
        if (payload?.error) message = payload.error
      } catch {
        /* keep the generic message */
      }
    }
    throw new Error(message)
  }
  return data as FunctionResult
}

/**
 * Sends a parsed sheet (header row + data rows, any title rows above the
 * header are fine) to the import function in chunks and merges the results.
 * If a chunk fails after earlier chunks were imported, the thrown error's
 * message says how many leads already went in.
 */
export async function importLeadGrid(
  grid: string[][],
  { dryRun = false, onProgress }: { dryRun?: boolean; onProgress?: (done: number, total: number) => void } = {},
): Promise<LeadImportSummary> {
  const summary: LeadImportSummary = {
    totalRows: 0,
    imported: 0,
    skippedDuplicates: 0,
    failed: 0,
    extraColumns: [],
    errors: [],
    duplicates: [],
  }
  const merge = (r: FunctionResult) => {
    summary.totalRows += r.total_rows
    summary.imported += dryRun ? r.ready : r.inserted
    summary.skippedDuplicates += r.skipped_duplicates
    summary.failed += r.failed
    summary.errors.push(...r.errors)
    for (const c of r.extra_columns ?? []) if (!summary.extraColumns.includes(c)) summary.extraColumns.push(c)
    summary.duplicates.push(...r.duplicates)
  }

  const size = dryRun ? DRY_RUN_CHUNK_ROWS : CHUNK_ROWS
  // First chunk: the function finds the header row itself.
  const first = await invoke({ rows: grid.slice(0, size), dry_run: dryRun })
  merge(first)
  const header = grid[first.header_row - 1]
  const dataTotal = grid.length - first.header_row
  onProgress?.(Math.min(size, grid.length) - first.header_row, dataTotal)

  for (let start = size; start < grid.length; start += size) {
    // Blank rows are kept for numbering; a chunk of only blank rows has nothing to send.
    if (grid.slice(start, start + size).every(isBlankRow)) continue
    try {
      merge(
        await invoke({
          rows: [header, ...grid.slice(start, start + size)],
          first_row_number: start + 1,
          dry_run: dryRun,
        }),
      )
    } catch (err) {
      const msg = (err as Error).message
      throw new Error(
        dryRun || summary.imported === 0
          ? msg
          : `${msg} (${summary.imported} lead${summary.imported === 1 ? ' was' : 's were'} imported before this, from rows above ${start + 1}.)`,
      )
    }
    onProgress?.(Math.min(start + size, grid.length) - first.header_row, dataTotal)
  }
  return summary
}
